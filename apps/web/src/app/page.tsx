"use client";

import { motion } from "framer-motion";
import Link from "next/link";
import { ArrowRight, Blocks, BookOpen, CircuitBoard, Code2, LogIn } from "lucide-react";
import MainLayout from "@/components/layout/MainLayout";
import OnboardingShell from "@/components/onboarding/OnboardingShell";
import WelcomeCard from "@/components/tour/WelcomeCard";
import { useAuth } from "@/contexts/AuthContext";
import { useProject } from "@/contexts/ProjectContext";
import { Button } from "@/components/ui/Button";
import { staggerContainer, staggerItem } from "@/components/ui/motion";
const platformPanels = [
  {
    id: "circuit-lab",
    title: "Circuit Lab",
    description: "Choose a coding mode first, then open the circuit workspace and build visually.",
    image: "/home/circuit-lab-preview.png",
    icon: <CircuitBoard size={18} />,
    accent: "text-teal-300 border-teal-300/20 bg-teal-400/10",
  },
  {
    id: "block-coding",
    title: "Block Coding",
    description: "Start straight in Blockly, without Circuit Lab. Pick your board in the workspace.",
    image: "/home/block-coding-preview.png",
    icon: <Blocks size={18} />,
    accent: "text-violet-300 border-violet-300/20 bg-violet-400/10",
  },
  {
    id: "text-coding",
    title: "Text Coding",
    description: "Open the code editor and pick your board there. Arduino uses C++; ESP and Pico use MicroPython.",
    image: "/home/text-coding-preview.png",
    icon: <Code2 size={18} />,
    accent: "text-sky-300 border-sky-300/20 bg-sky-400/10",
  },
] as const;

export default function WelcomePage() {
  const { user } = useAuth();
  const { setProjectId } = useProject();

  const panelHref: Record<(typeof platformPanels)[number]["id"], string> = {
    "circuit-lab": "/projects/select-mode?entry=circuit-lab",
    "block-coding": "/projects/select-board?entry=block-home&environment=physical",
    "text-coding": "/projects/select-board?entry=text-home&environment=physical",
  };

  return (
    <MainLayout>
      <OnboardingShell
        headerActions={
          user ? (
            <Link href="/dashboard"><Button variant="inverse">Open Workspace</Button></Link>
          ) : (
            <>
              <Link
                href="/login"
                className="inline-flex min-h-11 items-center gap-2 rounded-[18px] px-3 text-sm font-semibold text-white/74 transition-colors hover:text-white"
              >
                <LogIn size={16} />
                Sign in
              </Link>
              <Link href="/register"><Button className="bg-[linear-gradient(135deg,var(--brand-cta-from),var(--brand-cta-to))] text-white hover:opacity-90">Get Started</Button></Link>
            </>
          )
        }
        showVersion
        // Fits the window down to 700 px tall (sizes follow the window height); shorter windows scroll.
        contentClassName="pb-[clamp(0.75rem,2vh,2rem)] pt-[clamp(0.75rem,3vh,3rem)]"
      >
        <motion.div
          className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col justify-center gap-[clamp(1rem,4vh,4rem)]"
          variants={staggerContainer}
          initial="hidden"
          animate="visible"
        >
          <motion.section variants={staggerItem} className="flex flex-col items-center gap-[clamp(0.6rem,2.2vh,2rem)] text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-300/16 bg-sky-400/10 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-sky-200 sm:px-4 sm:text-[11px] sm:tracking-[0.2em]">
              <span className="h-2 w-2 rounded-full bg-sky-300/85" />
              Virtual simulator and real hardware
            </div>

            <h1 className="max-w-[20ch] bg-[linear-gradient(135deg,var(--brand-hero-1)_0%,var(--brand-hero-2)_38%,var(--brand-hero-3)_64%,var(--brand-hero-4)_100%)] bg-clip-text text-[clamp(2rem,min(6vw,7.2vh),5.5rem)] font-bold leading-[1.04] tracking-[-0.05em] text-transparent">
              Build circuits. Learn faster. Upload for real.
            </h1>

            <p className="max-w-[40rem] text-[clamp(0.9rem,min(1.6vw,2.3vh),1.125rem)] leading-[1.6] text-white/60">
              Start from the workspace you need right now: Circuit Lab, Blockly, text coding, or a guided lesson path.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-4">
              <Link href="/courses"><Button className="min-w-[190px] bg-[linear-gradient(135deg,var(--brand-cta-from),var(--brand-cta-to))] text-white hover:opacity-90" icon={<BookOpen size={18} />}>Study a Course</Button></Link>
            </div>
          </motion.section>

          <motion.section className="grid gap-[clamp(0.6rem,2vh,1.25rem)] sm:grid-cols-3" variants={staggerContainer} initial="hidden" animate="visible">
            {platformPanels.map((panel) => (
              <motion.div
                key={panel.id}
                variants={staggerItem}
                className="group"
              >
                <Link
                  href={panelHref[panel.id]}
                  onClick={() => setProjectId(null)}
                  className="block h-full overflow-hidden rounded-[22px] border border-white/10 bg-white/[0.03] text-left backdrop-blur-xl transition-all duration-300 hover:-translate-y-1.5 hover:border-white/18 hover:shadow-[0_28px_72px_-40px_rgba(0,0,0,0.88)] lg:rounded-[28px]"
                >
                {/* The picture's height follows the window height; phones show the cards as rows without it. */}
                <div className="hidden h-[clamp(80px,22vh,300px)] overflow-hidden border-b border-white/8 bg-[color:var(--ui-immersive-to)] sm:block">
                  <img src={panel.image} alt={panel.title} className="h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.03]" />
                </div>

                <div className="flex items-center gap-3 px-4 py-3 lg:px-6 lg:py-[clamp(0.75rem,2vh,1.25rem)]">
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] border ${panel.accent}`}>
                    {panel.icon}
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold tracking-[-0.03em] text-white">{panel.title}</h3>
                    <p className="line-clamp-2 text-[13px] leading-5 text-white/50 lg:text-sm">{panel.description}</p>
                  </div>
                  <ArrowRight size={16} className="ml-auto text-white/20 transition-all duration-300 group-hover:translate-x-1 group-hover:text-white/60" />
                </div>
                              </Link>
              </motion.div>
            ))}
          </motion.section>
        </motion.div>
      </OnboardingShell>
      <WelcomeCard />
    </MainLayout>
  );
}


