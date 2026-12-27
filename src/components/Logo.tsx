/** Temporary mark. To replace it, swap public/logo.svg (and rerun `npm run icons`). See docs/SETUP.md. */
export const Logo = ({ size = 32 }: { size?: number }) => <img src="/logo.svg" width={size} height={size} alt="" />
export const Wordmark = ({ size = 28 }: { size?: number }) => <span className="inline-flex items-center gap-2.5 font-semibold whitespace-nowrap tracking-tight"><Logo size={size} />Swovel HQ</span>
