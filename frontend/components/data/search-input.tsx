"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { useT } from "@/hooks/use-t";
import { cn } from "@/lib/utils";

/** Search box that reports changes after the user pauses typing. */
export function SearchInput({
  value,
  onChange,
  placeholder,
  label,
  delay = 300,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  delay?: number;
  className?: string;
}) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  const last = useRef(value);

  // Follow external changes (back button, cleared filters).
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setDraft(value);
    }
  }, [value]);

  useEffect(() => {
    if (draft === last.current) return;
    const timer = setTimeout(() => {
      last.current = draft.trim();
      onChange(draft.trim());
    }, delay);
    return () => clearTimeout(timer);
  }, [draft, delay, onChange]);

  return (
    <InputGroup className={cn("w-full sm:w-72", className)}>
      <InputGroupAddon>
        <Search aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={placeholder ?? t("common.searchPlaceholder")}
        aria-label={label ?? t("common.search")}
        type="search"
      />
      {draft && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label={t("common.clearSearch")}
            onClick={() => setDraft("")}
          >
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
