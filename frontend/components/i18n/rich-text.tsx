import { Fragment, type ReactNode } from "react";

/**
 * Renders a translated template whose {placeholders} are elements, e.g.
 * <RichText template={t("auth.demoHint")} values={{ password: <Kbd>…</Kbd> }} />.
 * Unknown placeholders are left as written.
 */
export function RichText({
  template,
  values,
}: {
  template: string;
  values: Record<string, ReactNode>;
}) {
  const parts = template.split(/(\{\w+\})/g);
  return (
    <>
      {parts.map((part, i) => {
        const name = /^\{(\w+)\}$/.exec(part)?.[1];
        return (
          <Fragment key={i}>{name !== undefined && name in values ? values[name] : part}</Fragment>
        );
      })}
    </>
  );
}
