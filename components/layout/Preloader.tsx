import Image from "next/image";

/** Brief brand splash on a fresh page load. It is pure CSS (a server component with no timers),
 * so it starts with the very first paint and is gone 0.8s later whether or not the JavaScript has
 * loaded yet: the server-rendered page underneath is readable straight away. It never blocks
 * taps (pointer-events: none), and users who prefer reduced motion don't see it at all. It lives
 * in the root layout, so client-side navigation never shows it again. */
export default function Preloader() {
  return (
    <div
      className="preloader-splash pointer-events-none fixed inset-0 z-[999] flex flex-col items-center justify-center gap-4 bg-bg"
      aria-hidden="true"
    >
      <Image src="/icons/icon-192.png" alt="" width={80} height={80} priority className="animate-preloader-breathe rounded-2xl" />
      <span className="animate-preloader-fade-in font-cinzel text-xl text-gold">ÍléOtaku</span>
    </div>
  );
}
