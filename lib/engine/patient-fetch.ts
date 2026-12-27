/**
 * lib/engine/patient-fetch.ts — a request whose answer may take many minutes.
 *
 * Node's fetch gives up when no answer has begun after 5 minutes, whatever limit the
 * caller sets. The engine answers /v1/init only when its models are loaded, and from a
 * slow disk that takes longer. It then finished loading for nobody, and the song had
 * failed. node:http has no such limit, so only the caller's own one counts.
 */
import http from "node:http";

export interface PatientRequest {
  method: "POST";
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}

/** Plain http only: the engine is on this computer. A passed limit throws the signal's reason, as fetch does. */
export function patientFetch(url: string, { method, headers, body, signal }: PatientRequest): Promise<Response> {
  return new Promise((resolve, reject) => {
    const fail = (err: Error) => reject(signal.aborted ? signal.reason : err);
    const request = http.request(url, { method, headers: { ...headers, "Content-Length": Buffer.byteLength(body) }, signal }, (answer) => {
      const parts: Buffer[] = [];
      answer.on("data", (part: Buffer) => parts.push(part));
      answer.on("error", fail);
      answer.on("end", () => resolve(new Response(Buffer.concat(parts), { status: answer.statusCode ?? 500 })));
    });
    request.on("error", fail);
    request.end(body);
  });
}
