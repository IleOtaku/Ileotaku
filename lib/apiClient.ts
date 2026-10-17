import { auth } from "./firebase";

/** All account-changing APIs derive identity from the Firebase token. */
export async function authenticatedJson<T>(
  path: string,
  body?: unknown,
): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in to continue.");
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${await user.getIdToken()}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      data.message ?? "Couldn't complete this request. Please try again.",
    );
  return data as T;
}
