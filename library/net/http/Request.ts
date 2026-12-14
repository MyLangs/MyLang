import { jsonText, put } from "../../kernel/data";
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";
import { URL } from "node:url";
import querystring from "node:querystring";
import { HttpResponse } from "./Response";
import { isTypeArgs } from "../../utils/utils";
import { HttpMethodBuilder } from "./HttpBuilder";
import { FunctionBuilderCodeError } from "../../FunctionBuilder";
import { unwrapBuffer } from "../../kernel/buffers";
import { security } from "../../../src/security";

const DefaultMaxResponseSize = 64 * 1024 ** 2;
const DefaultMaxDecompressedSize = 256 * 1024 ** 2;

function sizeOption(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;

  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new TypeError(
      "a size limit must be a positive whole number of bytes",
    );
  }

  return value;
}

function tooLarge(what: string, limit: number): Error {
  return Object.assign(
    new Error(
      `${what} is larger than ${limit} bytes; raise the limit to accept it`,
    ),
    { code: "RESPONSE_TOO_LARGE" },
  );
}

/**
 * The body, refused as soon as it passes a limit: the declared length is checked before
 * anything is read, and each chunk before it is kept, so a small compressed answer cannot
 * unfold into gigabytes.
 */
function readBody(
  res: http.IncomingMessage,
  limits: { response: number; decompressed: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    let kept = 0;
    let failed = false;

    const fail = (error: Error) => {
      failed = true;
      chunks.length = 0;
      res.destroy();
      reject(error);
    };

    if (Number(res.headers["content-length"]) > limits.response) {
      return fail(tooLarge("the response", limits.response));
    }

    const encoding = res.headers["content-encoding"];
    const decoder =
      encoding === "gzip"
        ? zlib.createGunzip()
        : encoding === "deflate"
          ? zlib.createInflate()
          : null;

    res.on("data", (chunk: Buffer) => {
      received += chunk.length;

      if (!failed && received > limits.response) {
        fail(tooLarge("the response", limits.response));
      }
    });

    const body: NodeJS.ReadableStream = decoder ? res.pipe(decoder) : res;
    const limit = decoder ? limits.decompressed : limits.response;

    body.on("data", (chunk: Buffer) => {
      if (failed) return;

      kept += chunk.length;

      if (kept > limit) {
        decoder?.destroy();
        return fail(
          tooLarge(
            decoder ? "the decompressed response" : "the response",
            limit,
          ),
        );
      }

      chunks.push(chunk);
    });

    body.on("end", () => {
      try {
        security.allocation(kept);
        resolve(Buffer.concat(chunks, kept));
      } catch (error) {
        reject(error);
      }
    });

    body.on("error", fail);
    res.on("error", fail);
  });
}

class HttpRequest extends HttpMethodBuilder {
  override call() {
    const [url, settings] = this.args;
    const options = this.optionsOf(settings);
    this.validateUrl(url);

    if (typeof options !== "object") {
      throw this.throwErrorFormatters(
        FunctionBuilderCodeError.ArgumentsTypeError,
        {
          propsName: "options",
          expectType: "object",
          received: isTypeArgs(options),
        },
      );
    }

    const parsedUrl = new URL(url);
    const isHttps = parsedUrl.protocol === "https:";
    const httpModule = isHttps ? https : http;

    const requestOptions: Record<string, any> = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (isHttps ? 443 : 80),
      path: parsedUrl.pathname + parsedUrl.search,
      method: options.method || "GET",
      headers: this.mergeHeaders(
        {
          "User-Agent": "HttpLib/1.0",
          Accept: "*/*",
          Connection: "close",
        },
        options.headers,
      ),
      timeout: options.timeout || 30000,
      ...options.requestOptions,
    };

    // the host the way the host picks it: an empty `hostname` falls through to `host`
    const connectHost = String(
      requestOptions["hostname"] || requestOptions["host"] || "localhost",
    );

    // `requestOptions` may move the connection elsewhere, so the place actually reached
    // is what is checked: a socket file, such as the Docker daemon's, is a file and needs
    // `--allow-read` and `--allow-write` for it, as `tcp.connectUnix` does
    if (requestOptions["socketPath"] != null) {
      this.checkPermission("read", String(requestOptions["socketPath"]));
      this.checkPermission("write", String(requestOptions["socketPath"]));
    } else {
      this.checkPermission(
        "net",
        `${connectHost}:${requestOptions["port"] || (isHttps ? 443 : 80)}`,
      );
    }

    const limits = {
      response: sizeOption(options.maxResponseSize, DefaultMaxResponseSize),
      decompressed: sizeOption(
        options.maxDecompressedSize,
        DefaultMaxDecompressedSize,
      ),
    };

    let currentRequest: http.ClientRequest | null = null;

    return {
      send: class extends HttpMethodBuilder {
        override call() {
          const [data] = this.args;

          return new Promise((resolve, reject) => {
            currentRequest = httpModule.request(
              requestOptions["socketPath"]
                ? requestOptions
                : {
                    ...requestOptions,
                    ...security.connectOptions(connectHost),
                  },
              (res: http.IncomingMessage) => {
                readBody(res, limits).then(
                  (responseData) => {
                    const response = new HttpResponse(
                      [
                        {
                          status: res.statusCode,
                          statusText: res.statusMessage,
                          headers: res.headers,
                          data: responseData,
                          url: url,
                        },
                      ],
                      [],
                      this.environment,
                    ).call();

                    resolve(response);
                  },
                  (error) => {
                    currentRequest?.destroy();
                    reject(this.throwErrorFormatters(error));
                  },
                );
              },
            );

            currentRequest.on("error", reject);
            currentRequest.on("timeout", () => {
              if (currentRequest) {
                currentRequest.destroy();
              }
              reject(
                this.throwErrorFormatters(
                  Object.assign(new Error("Request timeout"), {
                    code: "ETIMEDOUT",
                  }),
                ),
              );
            });

            if (data) {
              // Binary first: a `bytes` value is an object, so every branch below would
              // treat it as one - the JSON branch stringified it to `{"length":14}` and
              // the last branch handed the host an object it cannot write. Unwrapping it
              // to the bytes it holds is what the caller meant by passing it.
              const binary = unwrapBuffer(data);

              if (binary !== null) {
                currentRequest.write(
                  Buffer.from(
                    binary.buffer,
                    binary.byteOffset,
                    binary.byteLength,
                  ),
                );
              } else if (
                typeof data === "object" &&
                requestOptions.headers["content-type"]?.includes(
                  "application/json",
                )
              ) {
                currentRequest.write(jsonText(data));
              } else if (
                typeof data === "object" &&
                requestOptions.headers["content-type"]?.includes(
                  "application/x-www-form-urlencoded",
                )
              ) {
                currentRequest.write(querystring.stringify(data));
              } else {
                currentRequest.write(data);
              }
            }

            currentRequest.end();
          });
        }
      },

      abort: class extends HttpMethodBuilder {
        override call() {
          if (currentRequest) {
            currentRequest.destroy();
            return true;
          }
          return false;
        }
      },

      setHeader: class extends HttpMethodBuilder {
        override call() {
          const [name, value] = this.args;
          this.assertString(name, "name");
          put(requestOptions.headers, name.toLowerCase(), value);
          return new HttpRequest(
            [url, { ...options, headers: requestOptions.headers }],
            [],
            this.environment,
          ).call();
        }
      },

      setTimeout: class extends HttpMethodBuilder {
        override call() {
          const [timeout] = this.args;
          requestOptions.timeout = timeout;
          return new HttpRequest(
            [url, { ...options, timeout }],
            [],
            this.environment,
          ).call();
        }
      },
    };
  }
}

export { HttpRequest };
