import type {components} from "./schema/mado";

export type Problem = Partial<components["schemas"]["Problem"]>;

export const STEP_UP_REQUIRED = "MADO-0001";
export const SESSION_REQUIRED = "MADO-0002";

// ApiError is a problem+json answer, from the BFF or from a product through it.
export class ApiError extends Error {
  readonly status: number;
  readonly problem: Problem;

  constructor(status: number, problem: Problem) {
    super(problem.detail || problem.title || `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.problem = problem;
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

type Result<T> = {data?: T; error?: unknown; response: Response};

async function checkResult<T>(call: Promise<Result<T>>): Promise<Result<T>> {
  const result = await call;
  if (!result.response.ok) {
    throw new ApiError(result.response.status, readProblem(result.response.status, result.error));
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
