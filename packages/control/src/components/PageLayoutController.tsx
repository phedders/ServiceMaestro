import { useEffect, useRef } from "react";
import type { LayoutConfig } from "@sm/shared";

const CANDIDATE_TAGS = new Set([
  "SECTION",
  "ARTICLE",
  "DIV",
  "BUTTON",
  "LABEL",
  "A",
  "LI",
  "TR",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "TABLE",
]);

function pathFor(element: Element, root: Element): string {
  if (element === root) return "";
  const parts: number[] = [];
  let current: Element | null = element;
  while (current && current !== root) {
    const parent: Element | null = current.parentElement;
    if (!parent) return "";
    parts.unshift(Array.prototype.indexOf.call(parent.children, current));
    current = parent;
  }
  return parts.join("/");
}

function resolvePath(root: Element, path: string): Element | null {
  if (!path) return root;
  let current: Element = root;
  for (const part of path.split("/")) {
    const index = Number(part);
    if (!Number.isInteger(index) || index < 0) return null;
    const next = current.children[index];
    if (!next) return null;
    current = next;
  }
  return current;
}

function normaliseOrder(order: number[], count: number): number[] {
  const seen = new Set<number>();
  const result: number[] = [];
  for (const index of order) {
    if (index < 0 || index >= count || seen.has(index)) continue;
    seen.add(index);
    result.push(index);
  }
  for (let index = 0; index < count; index += 1) {
    if (!seen.has(index)) result.push(index);
  }
  return result;
}

function applyOrder(container: Element, order: number[]): number[] {
  const normalised = normaliseOrder(order, container.children.length);
  normalised.forEach((childIndex, position) => {
    const child = container.children[childIndex] as HTMLElement | undefined;
    if (child) child.style.order = String(position);
  });
  (container as HTMLElement).dataset.smLayoutOrder = normalised.join(",");
  return normalised;
}

function clearAppliedOrders(root: Element): void {
  root.querySelectorAll<HTMLElement>("[data-sm-layout-order]").forEach((container) => {
    delete container.dataset.smLayoutOrder;
    for (const child of Array.from(container.children)) {
      (child as HTMLElement).style.order = "";
    }
  });
}

function isLayoutCandidate(element: HTMLElement): boolean {
  if (!CANDIDATE_TAGS.has(element.tagName) && !element.classList.contains("chip")) {
    return false;
  }
  const parent = element.parentElement;
  if (!parent) return false;
  const display = window.getComputedStyle(parent).display;
  return display.includes("flex") || display.includes("grid");
}

function markCandidates(root: Element, enabled: boolean): void {
  root.querySelectorAll<HTMLElement>(".layout-movable").forEach((element) => {
    element.draggable = false;
    element.classList.remove("layout-movable");
  });
  if (!enabled) return;
  for (const element of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
    if (element.closest(".layout-mode-bar")) continue;
    if (!isLayoutCandidate(element)) continue;
    element.draggable = true;
    element.classList.add("layout-movable");
  }
}

export function PageLayoutController({
  page,
  layoutMode,
  config,
  onChange,
}: {
  page: string;
  layoutMode: boolean;
  config: LayoutConfig;
  onChange: (page: string, containerPath: string, order: number[]) => void;
}) {
  const configRef = useRef(config);
  const modeRef = useRef(layoutMode);
  const pageRef = useRef(page);
  const onChangeRef = useRef(onChange);
  const draggedRef = useRef<HTMLElement | null>(null);
  configRef.current = config;
  modeRef.current = layoutMode;
  pageRef.current = page;
  onChangeRef.current = onChange;

  useEffect(() => {
    const root = document.querySelector("main");
    if (!root) return;
    let frame = 0;
    const refresh = () => {
      clearAppliedOrders(root);
      const pageConfig = configRef.current.pages?.[pageRef.current] ?? {};
      for (const [containerPath, order] of Object.entries(pageConfig)) {
        const container = resolvePath(root, containerPath);
        if (container) applyOrder(container, order);
      }
      markCandidates(root, modeRef.current);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(refresh);
    };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      markCandidates(root, false);
    };
  }, [page, layoutMode, config]);

  useEffect(() => {
    if (!layoutMode) return;
    const root = document.querySelector("main");
    if (!root) return;

    const draggableFor = (target: EventTarget | null): HTMLElement | null => {
      if (!(target instanceof Element)) return null;
      const element = target.closest<HTMLElement>(".layout-movable");
      return element && root.contains(element) ? element : null;
    };

    const dragStart = (event: DragEvent) => {
      const element = draggableFor(event.target);
      if (!element) return;
      draggedRef.current = element;
      element.classList.add("layout-dragging");
      event.dataTransfer?.setData("text/plain", "layout");
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    };

    const dragOver = (event: DragEvent) => {
      const source = draggedRef.current;
      const target = draggableFor(event.target);
      if (!source || !target || source === target) return;
      if (source.parentElement !== target.parentElement) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    };

    const drop = (event: DragEvent) => {
      const source = draggedRef.current;
      const target = draggableFor(event.target);
      const parent = source?.parentElement;
      if (!source || !target || !parent || source.parentElement !== target.parentElement) return;
      event.preventDefault();
      const children = Array.from(parent.children) as HTMLElement[];
      const from = children.indexOf(source);
      const to = children.indexOf(target);
      if (from < 0 || to < 0) return;
      const current = parent.dataset.smLayoutOrder
        ? normaliseOrder(
            parent.dataset.smLayoutOrder.split(",").map((value) => Number(value)),
            children.length,
          )
        : children.map((_, index) => index);
      const rect = target.getBoundingClientRect();
      const horizontal =
        Math.abs(event.clientX - (rect.left + rect.width / 2)) >
        Math.abs(event.clientY - (rect.top + rect.height / 2));
      const after = horizontal
        ? event.clientX > rect.left + rect.width / 2
        : event.clientY > rect.top + rect.height / 2;
      const next = current.filter((index) => index !== from);
      const targetPosition = next.indexOf(to);
      const insertAt =
        targetPosition < 0 ? next.length : targetPosition + (after ? 1 : 0);
      next.splice(insertAt, 0, from);
      const parentPath = pathFor(parent, root);
      applyOrder(parent, next);
      onChangeRef.current(pageRef.current, parentPath, next);
      source.classList.remove("layout-dragging");
      draggedRef.current = null;
    };

    const dragEnd = () => {
      draggedRef.current?.classList.remove("layout-dragging");
      draggedRef.current = null;
    };

    root.addEventListener("dragstart", dragStart);
    root.addEventListener("dragover", dragOver);
    root.addEventListener("drop", drop);
    root.addEventListener("dragend", dragEnd);
    return () => {
      root.removeEventListener("dragstart", dragStart);
      root.removeEventListener("dragover", dragOver);
      root.removeEventListener("drop", drop);
      root.removeEventListener("dragend", dragEnd);
      draggedRef.current?.classList.remove("layout-dragging");
      draggedRef.current = null;
    };
  }, [layoutMode]);

  return null;
}
