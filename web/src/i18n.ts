import {createInstance} from "i18next";
import {initReactI18next} from "react-i18next";
import common from "./locales/en/common.json";
import audit from "./locales/en/audit.json";
import control from "./locales/en/control.json";
import errors from "./locales/en/errors.json";
import events from "./locales/en/events.json";
import extensions from "./locales/en/extensions.json";
import ledger from "./locales/en/ledger.json";
import licenses from "./locales/en/licenses.json";
import ops from "./locales/en/ops.json";
import org from "./locales/en/org.json";
import settings from "./locales/en/settings.json";
import signIn from "./locales/en/signIn.json";

export const resources = {
  en: {audit, common, control, errors, events, extensions, ledger, licenses, ops, org, settings, signIn},
} as const;

const i18n = createInstance();

void i18n.use(initReactI18next).init({
  resources,
  lng: "en",
  fallbackLng: "en",
  defaultNS: "common",
  ns: [
    "audit",
    "common",
    "control",
    "errors",
    "events",
    "extensions",
    "ledger",
    "licenses",
    "ops",
    "org",
    "settings",
    "signIn",
  ],
  interpolation: {escapeValue: false},
});

export default i18n;
