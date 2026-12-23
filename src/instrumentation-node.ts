import { runUpdateCheck } from "./lib/updater";

const minutes = Number(process.env.UPDATE_INTERVAL_MINUTES ?? 30);
/** Kurz nach dem Start prüfen, sonst verschiebt jeder Neustart den Check um ein volles Intervall. */
const FIRST_CHECK_MS = 60_000;

if (Number.isFinite(minutes) && minutes > 0) {
  const run = () =>
    runUpdateCheck()
      .then((summary) => {
        if (summary.updated.length || summary.failed.length) console.log("[updater]", summary);
      })
      .catch((error) => console.error("[updater]", error));

  setTimeout(run, FIRST_CHECK_MS);
  setInterval(run, minutes * 60_000);
}
