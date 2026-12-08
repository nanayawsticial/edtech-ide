import type { TourId } from "@/stores/tourStore";

export interface TourStep {
  /** The `data-tour` name of the control to point at (or several, comma-separated: the first on screen wins); none shows the card in the middle. */
  target?: string;
  title: string;
  body: string;
}

const boardStep: TourStep = {
  target: "board-menu",
  title: "Choose your board",
  body: "Pick the board you are using: Arduino Uno, ESP32 or Raspberry Pi Pico.",
};

const connectStep: TourStep = {
  target: "connect",
  title: "Connect your board",
  body: "Plug the board in with a USB cable, then click Connect.",
};

const uploadStep: TourStep = {
  target: "upload",
  title: "Upload",
  body: "Upload sends your program to the board. Verify only checks it for mistakes, and needs no board.",
};

const simulateStep: TourStep = {
  target: "simulate",
  title: "Run it in the simulator",
  body: "No board? Click Simulate to run your program on the circuit on screen.",
};

const finalStep: TourStep = {
  target: "more-menu",
  title: "You're ready!",
  body: "Watch this tour again any time from More, then Show tutorial. For a first project, try the LED lesson in Study a Course on the home page.",
};

/** Steps whose control isn't on screen (no board connected, a narrow window) are left out. */
export const TOURS: Record<TourId, TourStep[]> = {
  blocks: [
    {
      title: "Welcome to block coding",
      body: "You build programs by snapping blocks together. This short tour shows you around.",
    },
    {
      target: "block-groups",
      title: "Find blocks here",
      body: "Choose a group, then drag a block onto the canvas. You can also search for a block by name.",
    },
    {
      target: "block-canvas",
      title: "Build your program",
      body: "Snap blocks together here. Right-click any block and choose \"What does this block do?\" for help.",
    },
    boardStep,
    {
      target: "block-code",
      title: "See the real code",
      body: "Your blocks make real code. Open it here to see how each block matches a line.",
    },
    connectStep,
    uploadStep,
    simulateStep,
    {
      target: "block-monitor",
      title: "Serial Monitor",
      body: "Shows the messages your board prints. It opens by itself when a board connects.",
    },
    finalStep,
  ],
  text: [
    {
      title: "Welcome to text coding",
      body: "Write real Arduino C++ or MicroPython code, just like the pros. This short tour shows you around.",
    },
    {
      target: "code-editor",
      title: "Write your code here",
      body: "Type your program here. To make the text bigger, open More, then Preferences.",
    },
    {
      target: "files-rail",
      title: "Files and libraries",
      body: "Open your project's files, or add a library for a sensor or display.",
    },
    boardStep,
    {
      target: "verify",
      title: "Check your code",
      body: "Verify looks for mistakes in your code. You don't need a board for this.",
    },
    connectStep,
    uploadStep,
    simulateStep,
    {
      target: "right-rail",
      title: "Serial Monitor and Plotter",
      body: "Open the Terminal here to see what your board prints, or draw its numbers as a graph.",
    },
    finalStep,
  ],
  circuit: [
    {
      title: "Welcome to Circuit Lab",
      body: "Build and test circuits on screen, with no real parts needed. This short tour shows you around.",
    },
    {
      target: "parts-drawer, parts-toggle",
      title: "Add parts",
      body: "Open the parts drawer here, then drag a part, such as an LED or a resistor, onto the canvas.",
    },
    {
      target: "circuit-canvas",
      title: "Wire it up",
      body: "Start a wire on a pin and finish it on another pin. On a touchpad, scroll with two fingers to move around, and pinch to zoom.",
    },
    {
      target: "canvas-view-tools",
      title: "Zoom and fit",
      body: "These buttons zoom in and out and fit everything on screen, handy without a mouse wheel.",
    },
    {
      target: "project-steps",
      title: "Build, Code, Run",
      body: "Build the circuit, write its program with blocks or text, then run it.",
    },
    simulateStep,
    finalStep,
  ],
};
