"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Blocks, CircuitBoard, Code2, Compass, Lightbulb, type LucideIcon } from "lucide-react";
import { useProject } from "@/contexts/ProjectContext";
import { useTourHydration, useTourStore } from "@/stores/tourStore";

interface WelcomeChoice {
  id: string;
  title: string;
  description: string;
  icon: LucideIcon;
  href: string | null;
  recommended?: boolean;
}

const LED_LESSON_HREF =
  "/projects/start?mode=block&board=Arduino%20Uno&language=cpp&generator=arduino&environment=virtual&name=My%20first%20LED&lesson=light-emitting-diode-led";

const CHOICES: WelcomeChoice[] = [
  {
    id: "led",
    title: "Make an LED blink",
    description: "A guided first project with blocks. No board needed.",
    icon: Lightbulb,
    href: LED_LESSON_HREF,
    recommended: true,
  },
  {
    id: "blocks",
    title: "Code with blocks",
    description: "Snap blocks together, then upload to your board.",
    icon: Blocks,
    href: "/projects/select-board?entry=block-home&environment=physical",
  },
  {
    id: "text",
    title: "Write Arduino code",
    description: "Type C++ or MicroPython in the code editor.",
    icon: Code2,
    href: "/projects/select-board?entry=text-home&environment=physical",
  },
  {
    id: "circuit",
    title: "Build a circuit",
    description: "Wire parts on screen and run them in the simulator.",
    icon: CircuitBoard,
    href: "/projects/select-mode?entry=circuit-lab",
  },
  {
    id: "explore",
    title: "Just explore",
    description: "Look around on your own. Each workspace still shows a short tour the first time.",
    icon: Compass,
    href: null,
  },
];

/** The "What do you want to do?" card shown the first time the app opens. */
export default function WelcomeCard() {
  useTourHydration();
  const router = useRouter();
  const { setProjectId } = useProject();
  const welcomeDone = useTourStore((state) => state.welcomeDone);
  const hasHydrated = useTourStore((state) => state.hasHydrated);
  const finishWelcome = useTourStore((state) => state.finishWelcome);
  const firstRef = useRef<HTMLButtonElement>(null);
  const isOpen = hasHydrated && !welcomeDone;

  useEffect(() => {
    if (!isOpen) return;
    firstRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finishWelcome();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [finishWelcome, isOpen]);

  if (!isOpen) return null;

  const choose = (choice: WelcomeChoice) => {
    finishWelcome();
    if (!choice.href) return;
    setProjectId(null);
    router.push(choice.href);
  };

  return (
    <div className="fixed inset-0 z-[900] flex items-center justify-center overflow-y-auto bg-slate-950/70 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        className="my-auto w-full max-w-[560px] rounded-[24px] border border-[color:var(--ui-border-strong)] bg-[color:var(--ui-color-surface)] p-5 text-[var(--ui-color-text)] shadow-[0_40px_90px_-40px_rgba(0,0,0,0.9)] sm:p-7"
      >
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--ui-color-primary)]">Welcome to Sticial Studio</p>
        <h2 id="welcome-title" className="mt-2 text-2xl font-bold tracking-[-0.03em]">
          What do you want to do first?
        </h2>
        <p className="mt-1.5 text-[15px] leading-6 text-[var(--ui-color-text-muted)]">
          Pick one and we&apos;ll show you around. You can try the others any time from the home page.
        </p>

        <div className="mt-5 grid gap-2.5">
          {CHOICES.map((choice, position) => {
            const Icon = choice.icon;
            return (
              <button
                key={choice.id}
                ref={position === 0 ? firstRef : undefined}
                type="button"
                onClick={() => choose(choice)}
                className={`flex items-center gap-3 rounded-[16px] border px-4 py-3 text-left transition-all hover:-translate-y-0.5 hover:border-[color:var(--ui-color-primary)]/60 focus-visible:outline-2 focus-visible:outline-[color:var(--ui-color-primary)] ${
                  choice.recommended
                    ? "border-[color:var(--ui-color-primary)]/45 bg-[color:var(--ui-color-primary)]/10"
                    : "border-[color:var(--ui-border-soft)] bg-[color:var(--ui-surface-elevated)]"
                }`}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] border border-[color:var(--ui-border-soft)] text-[var(--ui-color-primary)]">
                  <Icon size={19} />
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
                    {choice.title}
                    {choice.recommended ? (
                      <span className="rounded-full bg-[color:var(--ui-color-primary-fill)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-white">
                        Best start
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block text-sm leading-5 text-[var(--ui-color-text-muted)]">{choice.description}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
