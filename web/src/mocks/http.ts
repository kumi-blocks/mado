import {createOpenApiHttp} from "openapi-msw";
import type {paths as MadoPaths} from "@/api/schema/mado";
import type {paths as KagiPaths} from "@/api/schema/kagi";
import type {paths as KanriPaths} from "@/api/schema/kanri";
import type {paths as KuraPaths} from "@/api/schema/kura";
import type {paths as NagarePaths} from "@/api/schema/nagare";
import type {paths as KirokuPaths} from "@/api/schema/kiroku";
import type {paths as MamoriPaths} from "@/api/schema/mamori";

export const bffHttp = createOpenApiHttp<MadoPaths>();
export const kagiHttp = createOpenApiHttp<KagiPaths>({baseUrl: "/api/kagi"});
export const kanriHttp = createOpenApiHttp<KanriPaths>({baseUrl: "/api/kanri"});
export const kuraHttp = createOpenApiHttp<KuraPaths>({baseUrl: "/api/kura"});
export const nagareHttp = createOpenApiHttp<NagarePaths>({baseUrl: "/api/nagare"});
export const kirokuHttp = createOpenApiHttp<KirokuPaths>({baseUrl: "/api/kiroku"});
export const mamoriHttp = createOpenApiHttp<MamoriPaths>({baseUrl: "/api/mamori"});
