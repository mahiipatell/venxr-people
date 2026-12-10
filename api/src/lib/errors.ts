// Every error the API sends has the same shape: { code, message, details? }.
// `message` is written for the person using the app; `code` is for the app's logic.

export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);
export const unauthorized = (message = "Your session has expired. Log in again.") =>
  new AppError(401, "UNAUTHORIZED", message);
export const forbidden = (message = "You don't have access to this.") => new AppError(403, "FORBIDDEN", message);
export const notFound = (message = "We couldn't find that.") => new AppError(404, "NOT_FOUND", message);
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);
