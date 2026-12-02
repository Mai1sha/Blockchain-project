type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = { jb_jobs: [], jb_bids: [], jb_nonces: [], kyc_applications: [] };
const buckets: Record<string, Map<string, { bytes: Uint8Array; type: string }>> = {};

const now = () => new Date().toISOString();
function defaults(table: string): Row {
  const base: Row = { created_at: now() };
  if (table === "jb_jobs") {
    return { ...base, id: crypto.randomUUID(), status: "open", selected_bid_id: null, spec_text: null, spec_hash: null, engagement_id: null, funded_tx: null, budget_wei: null, updated_at: now() };
  }
  if (table === "jb_bids") return { ...base, id: crypto.randomUUID(), status: "active", message: "", updated_at: now() };
  if (table === "jb_nonces") return { ...base, used_at: null };
  if (table === "kyc_applications") {
    return { ...base, id: crypto.randomUUID(), status: "submitted", review_note: null, reviewer_wallet: null, reviewed_at: null, credential_id: null, chain_tx: null, chain_recorded_at: null, updated_at: now() };
  }
  return base;
}

function uniqueViolation(table: string, rows: Row[], candidate: Row, selfId?: unknown): boolean {
  if (table === "jb_bids") {
    const live = ["active", "selected"];
    return live.includes(candidate.status as string) &&
      rows.some((r) => r.id !== selfId && r.job_id === candidate.job_id && r.provider_wallet === candidate.provider_wallet && live.includes(r.status as string));
  }
  if (table === "kyc_applications" && candidate.status === "submitted") {
    return rows.some((r) => r.id !== selfId && r.wallet === candidate.wallet && r.status === "submitted");
  }
  if (table === "jb_jobs" && candidate.engagement_id) {
    return rows.some((r) => r.id !== selfId && r.engagement_id === candidate.engagement_id);
  }
  return false;
}

class Query {
  private op: "select" | "insert" | "update" = "select";
  private filters: ((r: Row) => boolean)[] = [];
  private payload: Row = {};
  private cols = "*";
  private countMode = false;
  private head = false;
  private returning = false;
  private orderCol?: string;
  private asc = true;
  private limitN?: number;
  private mode: "many" | "single" | "maybe" = "many";
  constructor(private table: string) {}

  select(cols = "*", opts?: { count?: string; head?: boolean }) {
    if (this.op === "select") {
      this.cols = cols;
      this.countMode = !!opts?.count;
      this.head = !!opts?.head;
    } else {
      this.returning = true;
      this.cols = cols;
    }
    return this;
  }
  insert(row: Row) { this.op = "insert"; this.payload = row; return this; }
  update(row: Row) { this.op = "update"; this.payload = row; return this; }
  eq(c: string, v: unknown) { this.filters.push((r) => r[c] === v); return this; }
  in(c: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[c])); return this; }
  gte(c: string, v: string) { this.filters.push((r) => String(r[c]) >= v); return this; }
  gt(c: string, v: string) { this.filters.push((r) => new Date(String(r[c])).getTime() > new Date(v).getTime()); return this; }
  is(c: string, v: null) { this.filters.push((r) => r[c] === v); return this; }
  order(c: string, o?: { ascending?: boolean }) { this.orderCol = c; this.asc = o?.ascending ?? true; return this; }
  limit(n: number) { this.limitN = n; return this; }
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }

  private project(r: Row): Row {
    let out: Row = { ...r };
    if (!this.cols.includes("*")) {
      const names = this.cols.split(",").map((c) => c.trim()).filter(Boolean);
      out = Object.fromEntries(names.map((n) => [n, r[n] ?? null]));
    }
    if (this.cols.includes("job:jb_jobs")) {
      const job = tables.jb_jobs.find((j) => j.id === r.job_id);
      out.job = job ? { id: job.id, title: job.title, status: job.status, bid_deadline: job.bid_deadline, review_days: job.review_days, engagement_id: job.engagement_id, selected_bid_id: job.selected_bid_id, client_wallet: job.client_wallet } : null;
    }
    return structuredClone(out);
  }

  private run(): { data: unknown; error: unknown; count?: number } {
    const rows = tables[this.table];
    let result: Row[] = [];
    if (this.op === "insert") {
      const row = { ...defaults(this.table), ...this.payload };
      if (uniqueViolation(this.table, rows, row)) return { data: null, error: { code: "23505", message: "duplicate key" } };
      rows.push(row);
      result = [row];
    } else if (this.op === "update") {
      const targets = rows.filter((r) => this.filters.every((f) => f(r)));
      for (const t of targets) {
        if (uniqueViolation(this.table, rows, { ...t, ...this.payload }, t.id)) return { data: null, error: { code: "23505", message: "duplicate key" } };
      }
      for (const t of targets) Object.assign(t, this.payload);
      result = targets;
      if (!this.returning) return { data: null, error: null };
    } else {
      result = rows.filter((r) => this.filters.every((f) => f(r)));
      if (this.orderCol) {
        const c = this.orderCol;
        result = [...result].sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (this.asc ? 1 : -1));
      }
      if (this.limitN !== undefined) result = result.slice(0, this.limitN);
      if (this.countMode) return { data: this.head ? null : result.map((r) => this.project(r)), error: null, count: result.length };
    }
    const data = result.map((r) => this.project(r));
    if (this.mode === "single") return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { message: "not single" } };
    if (this.mode === "maybe") return data.length > 1 ? { data: null, error: { message: "multiple" } } : { data: data[0] ?? null, error: null };
    return { data, error: null };
  }

  then<T>(resolve: (v: { data: unknown; error: unknown; count?: number }) => T, reject?: (e: unknown) => T) {
    try {
      return Promise.resolve(resolve(this.run()));
    } catch (e) {
      return reject ? Promise.resolve(reject(e)) : Promise.reject(e);
    }
  }
}

function selectBid(p: Record<string, string>) {
  const job = tables.jb_jobs.find((j) => j.id === p.p_job_id);
  if (!job) return { data: null, error: { message: "JOB_NOT_FOUND" } };
  if (job.client_wallet !== p.p_client) return { data: null, error: { message: "NOT_JOB_CLIENT" } };
  if (job.status !== "open") return { data: null, error: { message: "JOB_NOT_OPEN" } };
  const bid = tables.jb_bids.find((b) => b.id === p.p_bid_id && b.job_id === p.p_job_id);
  if (!bid) return { data: null, error: { message: "BID_NOT_FOUND" } };
  if (bid.status !== "active") return { data: null, error: { message: "BID_NOT_ACTIVE" } };
  bid.status = "selected";
  for (const b of tables.jb_bids) if (b.job_id === p.p_job_id && b.id !== bid.id && b.status === "active") b.status = "not_selected";
  Object.assign(job, { status: "awarded", selected_bid_id: bid.id, spec_text: p.p_spec_text, spec_hash: p.p_spec_hash });
  return { data: null, error: null };
}

const storage = {
  from(bucket: string) {
    const files = (buckets[bucket] ??= new Map());
    return {
      upload(path: string, bytes: Uint8Array, opts?: { contentType?: string }) {
        if (files.has(path)) return Promise.resolve({ data: null, error: { message: "exists" } });
        files.set(path, { bytes, type: opts?.contentType ?? "application/octet-stream" });
        return Promise.resolve({ data: { path }, error: null });
      },
      download(path: string) {
        const f = files.get(path);
        return Promise.resolve(f ? { data: new Blob([f.bytes], { type: f.type }), error: null } : { data: null, error: { message: "not found" } });
      },
    };
  },
};

export function createClient(_url: string, _key: string, _opts?: unknown) {
  return {
    storage,
    from: (t: string) => new Query(t),
    rpc: (name: string, params: Record<string, string>) =>
      Promise.resolve(name === "jb_select_bid" ? selectBid(params) : { data: null, error: { message: "no such rpc" } }),
  };
}
