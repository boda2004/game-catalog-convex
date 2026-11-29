/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as auth from "../auth.js";
import type * as catalogActions from "../catalogActions.js";
import type * as games from "../games.js";
import type * as gamesInternal from "../gamesInternal.js";
import type * as http from "../http.js";
import type * as imports from "../imports.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_domain from "../lib/domain.js";
import type * as lib_userGames from "../lib/userGames.js";
import type * as linkedStores from "../linkedStores.js";
import type * as migrations from "../migrations.js";
import type * as providers_epic from "../providers/epic.js";
import type * as providers_gog from "../providers/gog.js";
import type * as providers_rawg from "../providers/rawg.js";
import type * as providers_steam from "../providers/steam.js";
import type * as router from "../router.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  catalogActions: typeof catalogActions;
  games: typeof games;
  gamesInternal: typeof gamesInternal;
  http: typeof http;
  imports: typeof imports;
  "lib/auth": typeof lib_auth;
  "lib/domain": typeof lib_domain;
  "lib/userGames": typeof lib_userGames;
  linkedStores: typeof linkedStores;
  migrations: typeof migrations;
  "providers/epic": typeof providers_epic;
  "providers/gog": typeof providers_gog;
  "providers/rawg": typeof providers_rawg;
  "providers/steam": typeof providers_steam;
  router: typeof router;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authEmail: import("@convex-dev/auth/components/email/_generated/component.js").ComponentApi<"authEmail">;
  authPassword: import("@convex-dev/auth/components/password/_generated/component.js").ComponentApi<"authPassword">;
  resend: import("@convex-dev/resend/_generated/component.js").ComponentApi<"resend">;
};
