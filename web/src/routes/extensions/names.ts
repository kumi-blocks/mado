import type {TFunction} from "i18next";

// translateExtension answers the name the console gives an extension, or the one Kanri uses for one it does not know.
export function translateExtension(t: TFunction<"extensions">, name: string): string {
  return t(`names.${name}`, {defaultValue: name});
}
