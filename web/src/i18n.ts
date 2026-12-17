import {createInstance} from "i18next";
import {initReactI18next} from "react-i18next";
import common from "./locales/en/common.json";
import errors from "./locales/en/errors.json";
import events from "./locales/en/events.json";
import ledger from "./locales/en/ledger.json";
import org from "./locales/en/org.json";

export const resources = {en: {common, errors, events, ledger, org}} as const;

const i18n = createInstance();

void i18n.use(initReactI18next).init({
  resources,
  lng: "en",
  fallbackLng: "en",
  defaultNS: "common",
  ns: ["common", "errors", "events", "ledger", "org"],
  interpolation: {escapeValue: false},
});

export default i18n;
