export function PageHead({ title, lede, children }: { title: string; lede?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 pt-10 pb-6 sm:pt-14">
      <div className="grid max-w-2xl gap-2">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        {lede && <p className="text-[17px] leading-relaxed text-muted-foreground">{lede}</p>}
      </div>
      {children}
    </div>
  );
}
