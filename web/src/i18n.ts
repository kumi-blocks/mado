import {createInstance} from "i18next";
import {initReactI18next} from "react-i18next";
import common from "./locales/en/common.json";
import errors from "./locales/en/errors.json";
import org from "./locales/en/org.json";

export const resources = {en: {common, errors, org}} as const;

const i18n = createInstance();

void i18n.use(initReactI18next).init({
  resources,
  lng: "en",
  fallbackLng: "en",
  defaultNS: "common",
  ns: ["common", "errors", "org"],
  interpolation: {escapeValue: false},
});

export default i18n;
