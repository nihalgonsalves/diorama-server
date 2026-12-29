/** Plain JSON, so that it can also be a queue's message. */
export type DeliveryJob =
  | { kind: "diorama"; dioramaId: string }
  | { kind: "subscription"; subscriptionId: string };

/**
 * Runs `WebhookDeliveries.handle` for a job, once or more. It may lose jobs, because the sweep
 * delivers what they would have. So it needs no transaction with the store. It can be timers in this
 * process, a queue, or a Durable Object's alarm.
 */
export type DeliveryScheduler = {
  schedule: (job: DeliveryJob, at?: Temporal.Instant) => Promise<void>;
};
