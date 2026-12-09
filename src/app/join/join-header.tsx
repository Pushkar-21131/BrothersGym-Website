import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import SiteThemeSelect from "../components/site-theme-select";

export default function JoinHeader({
  actionHref,
  actionLabel,
  skipLabel,
}: {
  actionHref: string;
  actionLabel: string;
  skipLabel: string;
}) {
  return (
    <>
      <a className="join-skip-link" href="#join-main">{skipLabel}</a>
      <header className="join-site-header">
        <div className="join-shell join-site-header-inner">
          <Link href="/" className="join-brand" aria-label="Brothers Gym home">
            <Image src="/images/favicon-48.png" alt="" width={40} height={40} unoptimized />
            <span translate="no">Brothers Gym</span>
          </Link>
          <div className="join-header-actions">
            <Link href={actionHref} className="join-header-link">
              {actionLabel} <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
            <SiteThemeSelect />
          </div>
        </div>
      </header>
    </>
  );
}
