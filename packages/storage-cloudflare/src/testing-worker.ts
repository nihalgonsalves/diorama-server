import { Diorama } from "./diorama-object.ts";

export { ChangeRelay, default } from "./worker.ts";

/** Lets a test stop a write between its access read and its commit. */
export class TestDiorama extends Diorama {
  readonly instance = crypto.randomUUID();
  #hold: PromiseWithResolvers<undefined> | undefined;
  #held = 0;

  protected override async readAccess(...args: Parameters<Diorama["readAccess"]>) {
    const access = await super.readAccess(...args);
    if (this.#hold) {
      this.#held += 1;
      await this.#hold.promise;
    }
    return access;
  }

  override async fetch(request: Request): Promise<Response> {
    switch (new URL(request.url).pathname.slice(1)) {
      case "hold":
        this.#hold = Promise.withResolvers();
        this.#held = 0;
        return new Response();
      case "held":
        return new Response(String(this.#held));
      case "release":
        this.#hold?.resolve(undefined);
        this.#hold = undefined;
        return new Response();
      case "instance":
        return new Response(this.instance);
      case "rows": {
        const { sql } = this.ctx.storage;
        const tables = sql
          .exec("select name from sqlite_master where name like 'page_%' and type = 'table'")
          .toArray();
        return Response.json(tables);
      }
      case "seq": {
        const { sql } = this.ctx.storage;
        const hasData = sql.exec("select 1 from sqlite_master where name = 'page_data'").toArray();
        if (hasData.length === 0) return new Response("0");
        const [row] = sql.exec<{ seq: number }>("select seq from page_data").toArray();
        return new Response(String(row?.seq ?? 0));
      }
      case "crash":
        this.ctx.abort("test crash");
        return new Response();
      default:
        return super.fetch(request);
    }
  }
}
