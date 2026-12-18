export function FlowLogo({ className }: { className: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the logo is a static PNG in public/.
    <img
      src="/flow-ai-logo.png"
      alt="Flow AI"
      width={1680}
      height={416}
      className={className}
    />
  )
}
