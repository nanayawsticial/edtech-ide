"use client";

import { ArrowLeft, Home } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/ui/cn";
import { popToPreviousPage } from "@/lib/navigation/inAppHistory";

type NavButtonVariant = "primary" | "secondary" | "soft" | "ghost" | "inverse";
type NavButtonSize = "sm" | "md" | "lg";

interface BackHomeButtonsProps {
  className?: string;
  buttonClassName?: string;
  backClassName?: string;
  homeClassName?: string;
  /** Classes for the words on both buttons, e.g. to hide them on narrow screens (icons stay). */
  labelClassName?: string;
  backFallbackHref?: string;
  homeHref?: string;
  backLabel?: string;
  homeLabel?: string;
  variant?: NavButtonVariant;
  size?: NavButtonSize;
}

export default function BackHomeButtons({
  className,
  buttonClassName,
  backClassName,
  homeClassName,
  labelClassName,
  backFallbackHref = "/",
  homeHref = "/",
  backLabel = "Back",
  homeLabel = "Home",
  variant = "secondary",
  size = "sm",
}: BackHomeButtonsProps) {
  const router = useRouter();
  const pathname = usePathname();

  const handleBack = () => {
    if (typeof window === "undefined") {
      router.push(backFallbackHref);
      return;
    }

    const previous = popToPreviousPage(window.location.pathname);
    if (previous) {
      router.push(previous);
      return;
    }

    if (pathname !== backFallbackHref) {
      router.push(backFallbackHref);
      return;
    }

    router.push(homeHref);
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <Button
        variant={variant}
        size={size}
        icon={<ArrowLeft size={16} />}
        onClick={handleBack}
        className={cn(buttonClassName, backClassName)}
        title={backLabel}
        aria-label={backLabel}
      >
        {labelClassName ? <span className={labelClassName}>{backLabel}</span> : backLabel}
      </Button>
      {/* No Home button on the home page itself. */}
      {pathname !== homeHref ? (
        <Button
          variant={variant}
          size={size}
          icon={<Home size={16} />}
          onClick={() => router.push(homeHref)}
          className={cn(buttonClassName, homeClassName)}
          title={homeLabel}
          aria-label={homeLabel}
        >
          {labelClassName ? <span className={labelClassName}>{homeLabel}</span> : homeLabel}
        </Button>
      ) : null}
    </div>
  );
}
