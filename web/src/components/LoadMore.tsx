import {useTranslation} from "react-i18next";
import {PendingButton} from "@/components/PendingButton";

export function LoadMore({hasMore, pending, onLoad}: {hasMore: boolean; pending: boolean; onLoad: () => void}) {
  const {t} = useTranslation();
  if (!hasMore) {
    return null;
  }
  return (
    <div className="mt-4 flex justify-center">
      <PendingButton variant="outline" pending={pending} onClick={onLoad}>
        {t("actions.loadMore")}
      </PendingButton>
    </div>
  );
}

export function EmptyRow({columns}: {columns: number}) {
  const {t} = useTranslation();
  return (
    <tr>
      <td colSpan={columns} className="p-4 text-center text-sm text-muted-foreground">
        {t("states.empty")}
      </td>
    </tr>
  );
}
