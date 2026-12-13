/** Demo only: enough of next/server for BlastLine's route handlers to run in the page. */
class Cookies {
  private readonly values = new Map<string, string>();
  get(name: string) { const value = this.values.get(name); return value === undefined ? undefined : { name, value }; }
  set(name: string, value: string) { this.values.set(name, value); }
  delete(name: string) { this.values.delete(name); }
}

export class NextRequest extends Request {
  readonly nextUrl: URL;
  readonly cookies = new Cookies();
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init);
    this.nextUrl = new URL(this.url);
  }
}

export class NextResponse<T = unknown> extends Response {
  readonly cookies = new Cookies();
  declare readonly __body?: T;

  static json<T>(body: T, init?: ResponseInit) {
    const headers = new Headers(init?.headers);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    return new NextResponse<T>(JSON.stringify(body), { ...init, headers });
  }

  static redirect(url: string | URL, init?: number | ResponseInit) {
    const status = typeof init === "number" ? init : init?.status ?? 307;
    return new NextResponse(null, { status, headers: { location: String(url) } });
  }

  static next() {
    return new NextResponse(null, { status: 200 });
  }
}

export const connection = async () => undefined;
export const after = (task: () => unknown) => { void Promise.resolve().then(task); };
