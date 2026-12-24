import type { DeployState } from "@/app/actions";

/** Lädt per XMLHttpRequest hoch, weil fetch keinen Fortschritt beim Senden meldet. */
export function upload(form: FormData, onProgress: (share: number) => void): Promise<NonNullable<DeployState>> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/deploy");
    request.responseType = "json";
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.upload.onload = () => onProgress(1);
    request.onload = () => {
      if (request.response) return resolve(request.response);
      const reason = request.status === 413 ? "Der Reverse Proxy hält den Upload für zu groß" : "Unerwartete Antwort";
      resolve({ error: `${reason} (HTTP ${request.status}).` });
    };
    request.onerror = () =>
      resolve({ error: "Verbindung abgebrochen. Ob etwas verteilt wurde, steht unter Verlauf." });
    request.send(form);
  });
}
