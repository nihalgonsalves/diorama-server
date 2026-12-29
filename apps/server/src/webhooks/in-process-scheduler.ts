import type {
  DeliveryJob,
  DeliveryScheduler,
} from "@diorama-server/core/events/delivery-scheduler";
import type { WebhookDeliveries } from "@diorama-server/core/events/webhook-deliveries";
import { runJobAndLogFailure } from "@diorama-server/telemetry/spans";

/** As many as the sender sends at once. A person's jobs over their own cap end at once, deferred. */
const maxConcurrentJobs = 20;

const sweepInterval = Temporal.Duration.from({ seconds: 30 });

/** Timers in this process. Every instance can run one: the store's leases keep them apart. */
export const createInProcessScheduler = () => {
  let deliveries: Pick<WebhookDeliveries, "handle" | "sweep"> | undefined;
  const timers = new Set<NodeJS.Timeout>();
  const running = new Set<Promise<void>>();
  const waitingByJob = new Map<string, () => Promise<void>>();

  const runWaiting = () => {
    while (running.size < maxConcurrentJobs) {
      const [next] = waitingByJob;
      if (!next) return;
      const [key, work] = next;
      waitingByJob.delete(key);
      const done = work().finally(() => {
        running.delete(done);
        runWaiting();
      });
      running.add(done);
    }
  };
  const run = (key: string, name: string, work: () => Promise<unknown>) => {
    if (!waitingByJob.has(key)) waitingByJob.set(key, async () => runJobAndLogFailure(name, work));
    runWaiting();
  };

  const scheduler: DeliveryScheduler = {
    schedule: async (job: DeliveryJob, at) => {
      const delay = at ? Temporal.Now.instant().until(at).total("milliseconds") : 0;
      const timer = setTimeout(
        () => {
          timers.delete(timer);
          run(JSON.stringify(job), "deliver comment events", async () => deliveries?.handle(job));
        },
        Math.max(0, delay),
      ).unref();
      timers.add(timer);
    },
  };

  return {
    scheduler,
    start: (started: Pick<WebhookDeliveries, "handle" | "sweep">): AsyncDisposable => {
      deliveries = started;
      const sweep = setInterval(() => {
        run("sweep", "sweep comment events", started.sweep);
      }, sweepInterval.total("milliseconds")).unref();
      return {
        [Symbol.asyncDispose]: async () => {
          deliveries = undefined;
          waitingByJob.clear();
          clearInterval(sweep);
          for (const timer of timers) clearTimeout(timer);
          await Promise.all(running);
        },
      };
    },
  };
};
