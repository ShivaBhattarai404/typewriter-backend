import { z } from "zod";

export const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(200),
  fullName: z.string().min(2).max(120),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200),
});

export const documentCreateSchema = z.object({
  clientId: z.string().uuid(),
  title: z.string().min(1).max(200),
  body: z.string().optional(),
});

export const membershipUpdateSchema = z.object({
  role: z.enum(["owner", "editor", "viewer"]),
});

export function parseBody(schema, body) {
  const result = schema.safeParse(body);
  if (!result.success) {
    const error = new Error("Validation failed");
    error.statusCode = 400;
    error.details = result.error.flatten();
    throw error;
  }
  return result.data;
}
