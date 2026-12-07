"use client";

import { CalendarRange, ChevronDown } from "lucide-react";
import { useState } from "react";
import type { DateRange as PickerRange } from "react-day-picker";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { useIsMobile } from "@/hooks/use-mobile";
import { useT } from "@/hooks/use-t";
import {
  businessToday,
  type DateRange,
  isoToLocalDate,
  localDateToIso,
  matchPreset,
  presetRange,
  RANGE_PRESETS,
} from "@/lib/dates";
import { formatBusinessDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Longest range the reports API accepts. */
const MAX_DAYS = 1100;

/** Date range control: quick presets plus a two-month calendar for custom ranges. */
export function DateRangePicker({
  value,
  onChange,
  className,
}: {
  value: DateRange;
  onChange: (range: DateRange) => void;
  className?: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<PickerRange | undefined>();
  const isMobile = useIsMobile();
  const today = businessToday();
  const preset = matchPreset(value, today);
  const label = preset
    ? t(`common.range.${preset}`)
    : value.from === value.to
      ? formatBusinessDate(value.from)
      : `${formatBusinessDate(value.from, "short")} – ${formatBusinessDate(value.to)}`;

  function choose(range: DateRange) {
    onChange(range);
    setOpen(false);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setDraft({ from: isoToLocalDate(value.from), to: isoToLocalDate(value.to) });
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" className={cn("justify-start font-normal", className)}>
          <CalendarRange className="text-muted-foreground" />
          <span className="truncate">{label}</span>
          <ChevronDown className="ml-auto text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <div className="flex flex-col sm:flex-row">
          <div className="flex flex-wrap gap-1 p-2 sm:w-36 sm:flex-col sm:flex-nowrap">
            {RANGE_PRESETS.map((p) => (
              <Button
                key={p.value}
                variant={preset === p.value ? "secondary" : "ghost"}
                size="sm"
                className="justify-start"
                onClick={() => choose(presetRange(p.value, today))}
              >
                {t(`common.range.${p.value}`)}
              </Button>
            ))}
          </div>
          <Separator orientation="vertical" className="hidden sm:block" />
          <div className="p-2">
            <Calendar
              mode="range"
              numberOfMonths={isMobile ? 1 : 2}
              defaultMonth={draft?.from}
              selected={draft}
              onSelect={setDraft}
              disabled={{ after: isoToLocalDate(today) }}
              max={MAX_DAYS}
            />
            <div className="flex items-center justify-end gap-2 border-t px-2 pt-2">
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                size="sm"
                disabled={!draft?.from}
                onClick={() =>
                  draft?.from &&
                  choose({
                    from: localDateToIso(draft.from),
                    to: localDateToIso(draft.to ?? draft.from),
                  })
                }
              >
                {t("common.apply")}
              </Button>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
