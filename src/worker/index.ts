import type { RowDataPacket } from "mysql2/promise";
import { createPool, lockName, ready } from "../lib/database";
import { reportEnvProblems } from "../lib/env";
import { recoverJobs } from "../lib/jobs";
import { sleep } from "../lib/timing";
import { errorMessage } from "../lib/util";
import { handlers } from "./handlers";
import { Runner } from "./runner";
import { schedules } from "./schedule";

const TICK_MS = 1_000;
const LOCK_CHECK_MS = 30_000;

/** Es darf nur ein Worker arbeiten. Beim Deploy wartet der neue, bis der alte beendet ist. */
async function becomeActive() {
  const connection = await createPool(1).getConnection();
  for (let first = true; ; first = false) {
    const [[row]] = await connection.query<RowDataPacket[]>("SELECT GET_LOCK(?, 10) AS ok", [lockName("worker")]);
    if (Number(row.ok) === 1) return connection;
    if (first) console.log("[worker] Ein anderer Worker ist aktiv, warte");
  }
}

async function main() {
  reportEnvProblems("worker");
  // Beim ersten Start ist die Datenbank oft noch nicht bereit
  for (;;) {
    try {
      await ready();
      break;
    } catch (error) {
      console.error("[worker] Datenbank nicht bereit:", errorMessage(error));
      await sleep(5_000);
    }
  }

  const connection = await becomeActive();
  const recovered = await recoverJobs();
  console.log(`[worker] aktiv${recovered ? `, ${recovered} unterbrochene Aufgaben übernommen` : ""}`);

  const runner = new Runner(handlers);
  const due = new Map(schedules.map((schedule) => [schedule, Date.now() + schedule.firstMs]));
  let stopping = false;
  let lastLockCheck = Date.now();
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => (stopping = true));

  while (!stopping) {
    try {
      if (Date.now() - lastLockCheck > LOCK_CHECK_MS) {
        const [[row]] = await connection.query<RowDataPacket[]>("SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS mine", [
          lockName("worker"),
        ]);
        if (Number(row.mine) !== 1) throw new Error("Sperre verloren");
        lastLockCheck = Date.now();
      }
    } catch (error) {
      // Ohne Sperre könnte ein zweiter Worker laufen. Der Neustart übernimmt die Aufgaben sauber.
      console.error("[worker] beende mich:", errorMessage(error));
      process.exit(1);
    }

    for (const [schedule, next] of due) {
      const every = schedule.everyMs();
      if (!every || Date.now() < next) continue;
      due.set(schedule, Date.now() + every);
      await schedule.run().catch((error) => console.error(`[worker] ${schedule.name}:`, errorMessage(error)));
    }
    await runner.tick().catch((error) => console.error("[worker]", errorMessage(error)));
    await sleep(TICK_MS);
  }

  console.log("[worker] beende laufende Aufgaben");
  await runner.drain();
  process.exit(0);
}

main().catch((error) => {
  console.error("[worker]", error);
  process.exit(1);
});
