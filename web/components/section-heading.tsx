export function SectionHeading({
  eyebrow,
  title,
  text,
  align = "left",
}: {
  eyebrow?: string;
  title: string;
  text?: string;
  align?: "left" | "center";
}) {
  return (
    <div className={align === "center" ? "mx-auto max-w-2xl text-center" : "max-w-2xl"}>
      {eyebrow ? (
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand">{eyebrow}</p>
      ) : null}
      <h2 className="mt-3 text-3xl leading-[1.1] text-ink sm:text-4xl lg:text-[2.75rem]">{title}</h2>
      {text ? <p className="lead mt-4">{text}</p> : null}
    </div>
  );
}
