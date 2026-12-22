import {type ComponentProps, useState} from "react";
import {useTranslation} from "react-i18next";
import {RiDownloadLine} from "@remixicon/react";
import type {ServedFile} from "@/api/problem";
import type {Button} from "@/components/ui/button";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem} from "@/components/ProblemAlert";
import {saveFile} from "@/lib/download";

interface DownloadButtonProps extends Pick<ComponentProps<typeof Button>, "variant" | "size" | "className"> {
  label: string;
  read: () => Promise<ServedFile>;
}

// DownloadButton fetches a file of a product and saves it. Unlike a link, a refusal shows as the product's problem.
export function DownloadButton({label, read, variant = "outline", ...props}: DownloadButtonProps) {
  const {t} = useTranslation();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      saveFile(await read());
    } catch (error) {
      notifyProblem(error, t);
    } finally {
      setBusy(false);
    }
  };
  return (
    <PendingButton type="button" variant={variant} pending={busy} onClick={() => void download()} {...props}>
      {!busy && <RiDownloadLine data-icon="inline-start" />}
      {label}
    </PendingButton>
  );
}
