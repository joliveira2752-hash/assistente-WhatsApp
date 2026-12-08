import { protectedRoute, json } from "../lib/http.js";
import { getSettings, updateSettings } from "../lib/store.js";

export const GET = protectedRoute(async () => json(await getSettings()));
export const PUT = protectedRoute(async (request) => json(await updateSettings(await request.json())));
