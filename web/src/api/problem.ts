import type {components} from "./schema/mado";

export type Problem = Partial<components["schemas"]["Problem"]>;

export const STEP_UP_REQUIRED = "MADO-0001";
// KAGI_MFA_REQUIRED is Kagi's own refusal of a session without the second factor, a 403 with no challenge (ADR 40).
export const KAGI_MFA_REQUIRED = "KAGI-0012";
export const SESSION_REQUIRED = "MADO-0002";

// ApiError is a problem+json answer, from the BFF or from a product through it.
export class ApiError extends Error {
  readonly status: number;
  readonly problem: Problem;
  // maxAge is how old, in seconds, the second factor may be, when the product asked for a recent one (RFC 9470).
  readonly maxAge?: number;

  constructor(status: number, problem: Problem, maxAge?: number) {
    super(problem.detail || problem.title || `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.problem = problem;
    this.maxAge = maxAge;
  }

  get code(): string {
    return this.problem.code ?? "";
  }

  get traceId(): string {
    return this.problem.trace_id ?? "";
  }
}

function readProblem(status: number, error: unknown): Problem {
  if (error && typeof error === "object") {
    return {...(error as Problem), status};
  }
  return {status, title: typeof error === "string" && error !== "" ? error : `HTTP ${status}`};
}

function readMaxAge(response: Response): number | undefined {
  const [, seconds] = /\bmax_age=(\d+)/.exec(response.headers.get("WWW-Authenticate") ?? "") ?? [];
  return seconds === undefined ? undefined : Number(seconds);
}

type Result<T> = {data?: T; error?: unknown; response: Response};

async function checkResult<T>(call: Promise<Result<T>>): Promise<Result<T>> {
  const result = await call;
  if (!result.response.ok) {
    throw new ApiError(
      result.response.status,
      readProblem(result.response.status, result.error),
      readMaxAge(result.response),
    );
  }
  return result;
}

// readData answers the body of a call that worked and throws an ApiError for any other.
export async function readData<T>(call: Promise<Result<T>>): Promise<NonNullable<T>> {
  const {data, response} = await checkResult(call);
  if (data === undefined || data === null) {
    throw new Error(`${response.url} answered ${response.status} without a body`);
  }
  return data;
}

// sendCommand runs a call whose answer has no body, such as a delete, and throws an ApiError when it fails.
export async function sendCommand<T>(call: Promise<Result<T>>): Promise<void> {
  await checkResult(call);
}

export function isApiError(error: unknown, code?: string): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code);
}

// isStepUp says whether signing in again with the second factor lets the call through.
export function isStepUp(error: unknown): error is ApiError {
  return isApiError(error, STEP_UP_REQUIRED) || isApiError(error, KAGI_MFA_REQUIRED);
}
