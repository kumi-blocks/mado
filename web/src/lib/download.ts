import type {ServedFile} from "@/api/problem";

// saveFile hands the browser a file to save, with the bytes as they were served.
export function saveFile({name, content}: ServedFile) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(content);
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
