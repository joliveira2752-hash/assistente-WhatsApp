import { protectedRoute, json } from "../lib/http.js";
import { listChats } from "../lib/store.js";

export const GET = protectedRoute(async () => json(await listChats()));
