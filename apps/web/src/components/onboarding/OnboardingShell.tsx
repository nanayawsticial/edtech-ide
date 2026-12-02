"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/ui/cn";
import ThemeToggle from "@/components/layout/ThemeToggle";
import BackHomeButtons from "@/components/layout/BackHomeButtons";
import { JourneyProgress } from "@/components/ui/JourneyProgress";
import { useAppVersion } from "@/lib/desktop/useAppVersion";

type JourneyStep = {
  label: string;
};

interface OnboardingShellProps {
  children: ReactNode;
  headerActions?: ReactNode;
  backHref?: string;
  backLabel?: string;
  steps?: JourneyStep[];
  activeIndex?: number;
  contentClassName?: string;
  bodyClassName?: string;
  /** Show the app's version beside the name (the home page). */
  showVersion?: boolean;
}

export default function OnboardingShell({
  children,
  headerActions,
  backHref,
  steps,
  activeIndex = 0,
  contentClassName,
  bodyClassName,
  showVersion = false,
}: OnboardingShellProps) {
  const version = useAppVersion();
  return (
    <section className="ui-page-shell relative flex min-h-full flex-1 flex-col overflow-auto">
      <div className="ui-page-backdrop" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[color:var(--ui-border-soft)]" />

      <div className={cn("relative z-10 mx-auto flex w-full max-w-[1560px] flex-1 flex-col px-4 py-[clamp(0.75rem,2.5vh,1.5rem)] sm:px-8 lg:px-10", bodyClassName)}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <Link href="/" className="inline-flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-[color:var(--ui-color-primary)]/10 border border-[color:var(--ui-color-primary)]/20 shadow-lg">
              <Sparkles size={18} className="text-[color:var(--ui-color-primary)]" />
            </span>
            <span className="text-base font-bold tracking-tight text-[color:var(--ui-color-text)]">Sticial Studio</span>
            {showVersion && version ? (
              <span className="rounded-full border border-[color:var(--ui-border-soft)] px-2 py-0.5 font-mono text-[11px] text-[color:var(--ui-color-text-soft)]" title="App version">
                v{version}
              </span>
            ) : null}
          </Link>

          <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
            <BackHomeButtons
              backFallbackHref={backHref ?? "/"}
              buttonClassName="min-h-11 rounded-[18px] px-4 py-2.5 text-sm font-semibold tracking-[-0.01em]"
            />
            {headerActions}
            {/* With its label from tablet size up; just the icon on phones, so the header fits one line. */}
            <ThemeToggle className="ui-foundation-panel-quiet hidden text-[color:var(--ui-color-text)] hover:border-[color:var(--ui-border-strong)] sm:inline-flex" showLabel />
            <ThemeToggle className="ui-foundation-panel-quiet text-[color:var(--ui-color-text)] hover:border-[color:var(--ui-border-strong)] sm:hidden" />
          </div>
        </div>

        {steps?.length ? (
          <div className="mt-8 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-end">
            <JourneyProgress steps={steps} activeIndex={activeIndex} tone="immersive" className="justify-start lg:justify-end" />
          </div>
        ) : null}

        <div className={cn("flex flex-1 flex-col", contentClassName)}>{children}</div>
      </div>
    </section>
  );
}
