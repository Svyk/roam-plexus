// Pure model for the unique Plexus empty-drawing welcome view: original Plexus constellation/astrolabe SVG emblem,
// read-only graph drawing milestone rank, and Plexus-native shortcut hints (no support/donation/social links).

export const DRAWINGS_COUNT_QUERY = `[:find (count ?b) . :where [?b :block/string ?s] (or [(clojure.string/starts-with? ?s "{{[[excalidraw]]}}")] [(clojure.string/starts-with? ?s "{{excalidraw}}")])]`;

export const PLEXUS_RANKS = Object.freeze([
  Object.freeze({ min: 0, title: "Spark of Thought", tier: "Ember" }),
  Object.freeze({ min: 5, title: "Thread Weaver", tier: "Copper" }),
  Object.freeze({ min: 20, title: "Constellation Maker", tier: "Silver" }),
  Object.freeze({ min: 50, title: "Atlas Builder", tier: "Cobalt" }),
  Object.freeze({ min: 150, title: "Architect of Graphs", tier: "Gold" }),
  Object.freeze({ min: 400, title: "Grand Cartographer", tier: "Astral" }),
]);

export function plexusRank(rawCount) {
  const count = Math.max(0, Math.floor(Number(rawCount) || 0));
  let idx = 0;
  for (let i = 0; i < PLEXUS_RANKS.length; i += 1) {
    if (count >= PLEXUS_RANKS[i].min) idx = i;
  }
  const cur = PLEXUS_RANKS[idx];
  const next = PLEXUS_RANKS[idx + 1] ?? null;
  if (!next) {
    return {
      count,
      title: cur.title,
      tier: cur.tier,
      remaining: 0,
      nextTitle: null,
      subtitle: `${cur.tier} · ${count.toLocaleString("en-US")} drawings across your graph`,
    };
  }
  const remaining = Math.max(1, next.min - count);
  const word = remaining === 1 ? "drawing" : "drawings";
  return {
    count,
    title: cur.title,
    tier: cur.tier,
    remaining,
    nextTitle: next.title,
    subtitle: `${cur.tier} · ${remaining} more ${word} until ${next.title}`,
  };
}

export function shouldShowWelcome({ enabled = true, dismissed = false, liveCount = 0, state = null } = {}) {
  if (enabled === false || dismissed) return false;
  if ((Number(liveCount) || 0) > 0) return false;
  if (state?.viewModeEnabled || state?.zenModeEnabled || state?.isLoading) return false;
  return true;
}

export function welcomeShortcuts({ mac = false, flipKey = null, browseKey = null } = {}) {
  const mod = mac ? "Shift+Option" : "Shift+Alt";
  return [
    { id: "browse", commandId: "pack.browser.browse", label: "Open Browse & Visual Library", key: browseKey ?? `${mod}+B` },
    { id: "framework", commandId: "pack.frameworks.framework", label: "Start from a Thinking Framework", key: "" },
    { id: "flip", commandId: "pack.flip.flip-drawing", label: "Flip between Drawing and Notes", key: flipKey ?? `${mod}+F` },
    { id: "tools", commandId: "pack.toolsdock.toggle", label: "Toggle Plexus Tools Panel", key: "" },
  ];
}

// Original hand-sketched Plexus constellation / astrolabe sigil (zero external deps, theme-aware via CSS vars).
export function plexusEmblemSvg() {
  return [
    '<svg class="plexus-welcome-svg" viewBox="0 0 160 160" width="144" height="144" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">',
    // Soft ambient aura behind the nexus
    '<circle cx="80" cy="80" r="54" fill="var(--plexus-wel-aura, rgba(99, 102, 241, 0.10))" />',
    // Tilted outer astrolabe rings (slightly organic paths for a sketched whiteboard feel)
    '<ellipse cx="80" cy="80" rx="64" ry="30" transform="rotate(-24 80 80)" stroke="var(--plexus-wel-ring, rgba(99, 102, 241, 0.42))" stroke-width="1.6" stroke-dasharray="5 4" stroke-linecap="round" />',
    '<ellipse cx="80" cy="80" rx="60" ry="26" transform="rotate(34 80 80)" stroke="var(--plexus-wel-ring-2, rgba(217, 119, 6, 0.35))" stroke-width="1.4" stroke-linecap="round" />',
    // Interwoven plexus filaments connecting the 6 constellation nodes
    '<path d="M80 22 C96 42, 112 52, 130 56 C122 76, 122 86, 128 106 C108 114, 96 122, 80 138 C64 122, 52 114, 32 106 C38 86, 38 76, 30 56 C48 52, 64 42, 80 22 Z" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="1.75" stroke-linejoin="round" fill="var(--plexus-wel-facet, rgba(124, 92, 255, 0.12))" />',
    // Cross-graph chords through the nexus
    '<path d="M80 22 Q78 80 80 138 M30 56 Q80 82 128 106 M130 56 Q80 78 32 106" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="1.35" stroke-opacity="0.58" stroke-linecap="round" />',
    // Central faceted prism crystal
    '<polygon points="80,46 108,80 80,114 52,80" fill="var(--plexus-wel-core, rgba(99, 102, 241, 0.24))" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="2" stroke-linejoin="round" />',
    '<polygon points="80,46 108,80 80,82" fill="var(--plexus-wel-hi, rgba(167, 139, 250, 0.35))" />',
    '<polygon points="80,114 52,80 80,82" fill="var(--plexus-wel-lo, rgba(67, 56, 202, 0.28))" />',
    // Fine hand-sketched hachure lines inside lower facet
    '<path d="M62 88 L78 96 M68 96 L80 103 M74 104 L82 109" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="1" stroke-opacity="0.45" stroke-linecap="round" />',
    // Luminous 4-point compass star at the heart of the plexus
    '<path d="M80 63 L84.5 75.5 L97 80 L84.5 84.5 L80 97 L75.5 84.5 L63 80 L75.5 75.5 Z" fill="var(--plexus-wel-gold, #f59f00)" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="1.5" stroke-linejoin="round" />',
    '<circle cx="80" cy="80" r="2.6" fill="var(--plexus-wel-bg, #ffffff)" />',
    // Six constellation satellite nodes
    '<circle cx="80" cy="22" r="5" fill="var(--plexus-wel-node, #7048e8)" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="1.7" />',
    '<circle cx="130" cy="56" r="4.5" fill="var(--plexus-wel-gold, #f59f00)" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="1.6" />',
    '<circle cx="128" cy="106" r="4.5" fill="var(--plexus-wel-node-2, #228be6)" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="1.6" />',
    '<circle cx="80" cy="138" r="5" fill="var(--plexus-wel-node, #7048e8)" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="1.7" />',
    '<circle cx="32" cy="106" r="4.5" fill="var(--plexus-wel-gold, #f59f00)" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="1.6" />',
    '<circle cx="30" cy="56" r="4.5" fill="var(--plexus-wel-node-2, #228be6)" stroke="var(--plexus-wel-ink, #3b3f5c)" stroke-width="1.6" />',
    // Two tiny distant star flecks on the orbits
    '<circle cx="139" cy="36" r="2" fill="var(--plexus-wel-gold, #f59f00)" opacity="0.85" />',
    '<circle cx="21" cy="122" r="2" fill="var(--plexus-wel-node, #7048e8)" opacity="0.75" />',
    '</svg>',
  ].join("");
}
