import type {ReactNode} from "react";
import {useTranslation} from "react-i18next";
import {RiArrowRightUpLine, RiFileCopyLine, RiMore2Line} from "@remixicon/react";
import {toast} from "sonner";
import {Avatar, AvatarFallback} from "@/components/ui/avatar";
import {Button} from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// readInitials answers up to two letters for an avatar: the first of the first and last words of the name.
export function readInitials(name: string): string {
  const words = name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase());
  if (words.length === 0) return "?";
  return words.length === 1 ? words[0] : words[0] + words[words.length - 1];
}

// PersonAvatar shows the initials of a person, since Kagi keeps no picture of them.
export function PersonAvatar({name, size = "sm"}: {name: string; size?: "sm" | "default" | "lg"}) {
  return (
    <Avatar size={size} aria-hidden>
      <AvatarFallback className="font-medium">{readInitials(name)}</AvatarFallback>
    </Avatar>
  );
}

export interface CopyAction {
  label: string;
  value: string;
}

// RowMenu is the actions of a table row: open the record, and copy its machine values.
export function RowMenu({name, onOpen, copies}: {name: string; onOpen: () => void; copies: CopyAction[]}) {
  const {t} = useTranslation("org");
  const copy = (value: string) =>
    void navigator.clipboard.writeText(value).then(() => toast.success(t("rowActions.copied")));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("rowActions.label", {name})}
            className="text-muted-foreground"
          />
        }
      >
        <RiMore2Line />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={onOpen}>
            <RiArrowRightUpLine />
            {t("rowActions.open")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {copies.length > 0 && <DropdownMenuSeparator />}
        {copies.length > 0 && (
          <DropdownMenuGroup>
            {copies.map((action) => (
              <DropdownMenuItem key={action.label} onClick={() => copy(action.value)}>
                <RiFileCopyLine />
                {action.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// MetaLine is a muted second line under a table cell's main value.
export function MetaLine({children}: {children: ReactNode}) {
  return <span className="block truncate text-xs text-muted-foreground">{children}</span>;
}
