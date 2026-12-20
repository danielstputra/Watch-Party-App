export function BrandLogo({ size = 28 }: { size?: number }) {
  return (
    <img
      src="/ldr-room-logo.png"
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className="shrink-0 rounded-[6px] object-cover"
    />
  );
}
