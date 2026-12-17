export type PieceReaction = 'hop' | 'bat' | 'bump' | 'toss' | 'tremble' | 'wind' | 'swell' | 'zap' | 'awe';

export type HomeAnimalMeta = {
  id: string;
  piece: string;
  alt: string;
  juvenile?: boolean;
  gap: number;
  lift: number;
  area: number;
  pieceReaction: PieceReaction;
};

export const HOME_ANIMAL_CYCLE_MS = 1480;

export const HOME_ANIMALS: HomeAnimalMeta[] = [
  {id: 'rabbit', piece: '桂', alt: '桂の駒へ跳ぶウサギ', gap: 8, lift: 0, area: 19500, pieceReaction: 'hop'},
  {id: 'cat', piece: '歩', alt: '歩の駒にじゃれる猫', gap: 6, lift: 0, area: 19800, pieceReaction: 'bat'},
  {id: 'fox', piece: '銀', alt: '銀の駒へ跳ねるキツネ', gap: 6, lift: 0, area: 20500, pieceReaction: 'hop'},
  {id: 'dragon', piece: '龍', alt: '龍の駒と昇る龍', gap: 6, lift: 6, area: 22500, pieceReaction: 'awe'},
  {id: 'horse', piece: '馬', alt: '馬の駒のそばで跳ねる馬', gap: 6, lift: 0, area: 21500, pieceReaction: 'hop'},
  {id: 'uribo', piece: '香', alt: '香の駒へ駆けるウリボー', juvenile: true, gap: 6, lift: 0, area: 13200, pieceReaction: 'bump'},
  {id: 'boar', piece: '成香', alt: '成香の駒へ踏み込むイノシシ', gap: 6, lift: 0, area: 22000, pieceReaction: 'toss'},
  {id: 'chick', piece: '歩', alt: '歩の駒のそばで羽ばたくヒヨコ', juvenile: true, gap: 8, lift: 0, area: 12400, pieceReaction: 'hop'},
  {id: 'rooster', piece: 'と', alt: 'と金のそばで鳴く雄鶏', gap: 8, lift: 0, area: 21500, pieceReaction: 'tremble'},
  {id: 'baby-penguin', piece: '歩', alt: '歩の駒へ跳ねる赤ちゃんペンギン', juvenile: true, gap: 8, lift: 0, area: 11800, pieceReaction: 'hop'},
  {id: 'penguin', piece: 'と', alt: 'と金のそばで羽ばたくペンギン', gap: 8, lift: 0, area: 21000, pieceReaction: 'hop'},
  {id: 'lion', piece: '王', alt: '王の駒のそばで吠えるライオン', gap: 8, lift: 0, area: 22500, pieceReaction: 'tremble'},
  {id: 'falcon', piece: '飛', alt: '飛の駒へ舞い降りるハヤブサ', gap: 8, lift: 18, area: 21500, pieceReaction: 'wind'},
  {id: 'owl', piece: '角', alt: '角の駒のそばで羽ばたくフクロウ', gap: 8, lift: 0, area: 20500, pieceReaction: 'hop'},
  {id: 'whale', piece: '金', alt: '金の駒のそばで潮を吹くクジラ', gap: 6, lift: 10, area: 22000, pieceReaction: 'swell'},
  {id: 'dolphin', piece: '金', alt: '金の駒へ跳ねるイルカ', gap: 8, lift: 16, area: 21000, pieceReaction: 'swell'},
  {id: 'crab', piece: '金', alt: '金の駒のそばで跳ねるカニ', gap: 6, lift: 0, area: 21500, pieceReaction: 'hop'},
  {id: 'otter', piece: '歩', alt: '歩の駒をのぞくカワウソ', gap: 8, lift: 0, area: 20800, pieceReaction: 'hop'},
  {id: 'chameleon', piece: '桂', alt: '桂の駒のそばで舌を伸ばすカメレオン', gap: 8, lift: 0, area: 21500, pieceReaction: 'zap'},
];

export const HOME_ANIMAL_BY_ID: Record<string, HomeAnimalMeta> = Object.fromEntries(
  HOME_ANIMALS.map((animal) => [animal.id, animal])
);

export const HOME_ANIMAL_STYLES = `
.ha-scene .ha-actor,
.ha-scene .ha-piece-inner {
  transform-origin: 0 0;
}
.ha-scene .ha-f1 { opacity: 1; }
.ha-scene .ha-f2,
.ha-scene .ha-f3 { opacity: 0; }

/* Standard 3-frame pose timing: Idle -> Anticipation (Frame 2) -> Climax Action (Frame 3) -> Settle (Frame 2 -> Frame 1) */
svg[data-animating] .ha-frames-std .ha-f1 { animation: ha-show-f1 1.48s steps(1, end) infinite; }
svg[data-animating] .ha-frames-std .ha-f2 { animation: ha-show-f2 1.48s steps(1, end) infinite; }
svg[data-animating] .ha-frames-std .ha-f3 { animation: ha-show-f3 1.48s steps(1, end) infinite; }

@keyframes ha-show-f1 {
  0% { opacity: 1; }
  8% { opacity: 0; }
  84% { opacity: 1; }
  100% { opacity: 1; }
}
@keyframes ha-show-f2 {
  0% { opacity: 0; }
  8% { opacity: 1; }
  28% { opacity: 0; }
  74% { opacity: 1; }
  84% { opacity: 0; }
  100% { opacity: 0; }
}
@keyframes ha-show-f3 {
  0% { opacity: 0; }
  28% { opacity: 1; }
  74% { opacity: 0; }
  100% { opacity: 0; }
}

/* Extended anticipation timing for Owl (shows curious head-tilt clearly before wide wing spread!) & Cat (play-bow wiggle!) */
svg[data-animating] .ha-frames-long2 .ha-f1 { animation: ha-long2-f1 1.48s steps(1, end) infinite; }
svg[data-animating] .ha-frames-long2 .ha-f2 { animation: ha-long2-f2 1.48s steps(1, end) infinite; }
svg[data-animating] .ha-frames-long2 .ha-f3 { animation: ha-long2-f3 1.48s steps(1, end) infinite; }

@keyframes ha-long2-f1 {
  0% { opacity: 1; }
  7% { opacity: 0; }
  86% { opacity: 1; }
  100% { opacity: 1; }
}
@keyframes ha-long2-f2 {
  0% { opacity: 0; }
  7% { opacity: 1; }
  38% { opacity: 0; }
  76% { opacity: 1; }
  86% { opacity: 0; }
  100% { opacity: 0; }
}
@keyframes ha-long2-f3 {
  0% { opacity: 0; }
  38% { opacity: 1; }
  76% { opacity: 0; }
  100% { opacity: 0; }
}

/* 1. Rabbit: deep spring crouch -> soaring knight-like high leap toward 桂! */
svg[data-animating] .ha-rabbit .ha-actor { animation: ha-traj-rabbit 1.48s cubic-bezier(.32,0,.22,1) infinite; }
@keyframes ha-traj-rabbit {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  18% { transform: translate(-10px, 6px) rotate(3deg) scale(1.10, 0.86); }
  45% { transform: translate(24px, -44px) rotate(-10deg) scale(1.06, 1.06); }
  66% { transform: translate(30px, -16px) rotate(12deg) scale(1.03, 1.03); }
  79% { transform: translate(8px, 5px) rotate(2deg) scale(1.08, 0.89); }
}

/* 2. Cat: playful butt-wiggle play-bow -> big pouncing cat-punch onto 歩! */
svg[data-animating] .ha-cat .ha-actor { animation: ha-traj-cat 1.48s ease-in-out infinite; }
@keyframes ha-traj-cat {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  14% { transform: translate(-12px, 4px) rotate(-4deg) scale(1.06, 0.92); }
  24% { transform: translate(-14px, 3px) rotate(4deg) scale(1.08, 0.90); }
  34% { transform: translate(-12px, 5px) rotate(-3deg) scale(1.10, 0.88); }
  50% { transform: translate(26px, -24px) rotate(8deg) scale(1.08, 1.06); }
  66% { transform: translate(22px, -6px) rotate(12deg) scale(1.05, 0.96); }
  80% { transform: translate(4px, 4px) rotate(-2deg) scale(1.06, 0.92); }
}

/* 3. Fox: low crouch -> iconic high-arcing snow-pounce dive! */
svg[data-animating] .ha-fox .ha-actor { animation: ha-traj-fox 1.48s cubic-bezier(.32,0,.22,1) infinite; }
@keyframes ha-traj-fox {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  19% { transform: translate(-12px, 6px) rotate(-3deg) scale(1.10, 0.87); }
  44% { transform: translate(18px, -42px) rotate(-8deg) scale(1.06, 1.06); }
  65% { transform: translate(28px, -12px) rotate(18deg) scale(1.04, 1.02); }
  79% { transform: translate(6px, 5px) rotate(2deg) scale(1.08, 0.90); }
}

/* 4. Dragon: coiling low -> majestic soaring Nobori-ryu ascent! */
svg[data-animating] .ha-dragon .ha-actor { animation: ha-traj-dragon 1.48s ease-in-out infinite; }
@keyframes ha-traj-dragon {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  20% { transform: translate(-8px, 14px) rotate(4deg) scale(1.07, 0.89); }
  48% { transform: translate(16px, -42px) rotate(-14deg) scale(1.09, 1.09); }
  66% { transform: translate(22px, -32px) rotate(-6deg) scale(1.07, 1.07); }
  82% { transform: translate(4px, 6px) rotate(2deg) scale(1.03, 0.96); }
}

/* 5. Horse: gathering weight -> dramatic joyful rearing neigh & hoof-paw! */
svg[data-animating] .ha-horse .ha-actor { animation: ha-traj-horse 1.48s ease-in-out infinite; }
@keyframes ha-traj-horse {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  18% { transform: translate(-8px, 4px) rotate(-4deg) scale(1.06, 0.92); }
  40% { transform: translate(10px, -26px) rotate(-14deg) scale(1.09, 1.09); }
  54% { transform: translate(12px, -18px) rotate(-9deg) scale(1.07, 1.07); }
  66% { transform: translate(14px, -24px) rotate(-13deg) scale(1.09, 1.09); }
  80% { transform: translate(3px, 4px) rotate(2deg) scale(1.06, 0.92); }
}

/* 6. Uribo: scraping dirt back -> full-speed nose-charge tackle into 香! */
svg[data-animating] .ha-uribo .ha-actor { animation: ha-traj-uribo 1.48s cubic-bezier(.34,0,.2,1) infinite; }
@keyframes ha-traj-uribo {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  14% { transform: translate(-18px, 3px) rotate(-3deg) scale(1.06, 0.92); }
  25% { transform: translate(-22px, 4px) rotate(2deg) scale(1.10, 0.88); }
  44% { transform: translate(28px, -10px) rotate(4deg) scale(1.10, 0.96); }
  58% { transform: translate(30px, -4px) rotate(-3deg) scale(1.06, 1.02); }
  78% { transform: translate(-4px, 3px) rotate(0deg) scale(1.05, 0.94); }
}

/* 7. Boar: heavy shoulder crouch -> mighty upward tusk-thrust & snort! */
svg[data-animating] .ha-boar .ha-actor { animation: ha-traj-boar 1.48s ease-in-out infinite; }
@keyframes ha-traj-boar {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  20% { transform: translate(-14px, 6px) rotate(4deg) scale(1.09, 0.88); }
  45% { transform: translate(22px, -20px) rotate(-12deg) scale(1.10, 1.08); }
  64% { transform: translate(20px, -14px) rotate(-8deg) scale(1.08, 1.06); }
  80% { transform: translate(4px, 5px) rotate(2deg) scale(1.06, 0.92); }
}

/* 8. Chick: round mochi squat -> double ecstatic wing-flapping big hop! */
svg[data-animating] .ha-chick .ha-actor { animation: ha-traj-chick 1.48s ease-in-out infinite; }
@keyframes ha-traj-chick {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  18% { transform: translate(-2px, 7px) rotate(0deg) scale(1.16, 0.82); }
  38% { transform: translate(12px, -36px) rotate(-9deg) scale(1.09, 1.09); }
  52% { transform: translate(16px, -18px) rotate(8deg) scale(1.06, 1.02); }
  66% { transform: translate(20px, -34px) rotate(-7deg) scale(1.09, 1.09); }
  80% { transform: translate(6px, 5px) rotate(0deg) scale(1.12, 0.86); }
}

/* 9. Rooster: deep breath crouch -> jumping full-power morning crow! */
svg[data-animating] .ha-rooster .ha-actor { animation: ha-traj-rooster 1.48s ease-in-out infinite; }
@keyframes ha-traj-rooster {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  20% { transform: translate(-8px, 7px) rotate(5deg) scale(1.10, 0.86); }
  36% { transform: translate(10px, -24px) rotate(-10deg) scale(1.12, 1.12); }
  50% { transform: translate(10px, -18px) rotate(-6deg) scale(1.07, 1.07); }
  64% { transform: translate(12px, -26px) rotate(-11deg) scale(1.13, 1.13); }
  80% { transform: translate(2px, 5px) rotate(2deg) scale(1.07, 0.91); }
}

/* 10. Baby penguin: waddle tilt -> double joyful banzai waddle-hop! */
svg[data-animating] .ha-baby-penguin .ha-actor { animation: ha-traj-bpenguin 1.48s ease-in-out infinite; }
@keyframes ha-traj-bpenguin {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  18% { transform: translate(-6px, 5px) rotate(-10deg) scale(1.10, 0.88); }
  38% { transform: translate(10px, -30px) rotate(10deg) scale(1.09, 1.09); }
  52% { transform: translate(15px, -4px) rotate(-9deg) scale(1.10, 0.89); }
  67% { transform: translate(22px, -28px) rotate(9deg) scale(1.09, 1.09); }
  81% { transform: translate(6px, 4px) rotate(-3deg) scale(1.08, 0.91); }
}

/* 11. Adult penguin: flippers-back crouch -> ecstatic skyward display bounce! */
svg[data-animating] .ha-penguin .ha-actor { animation: ha-traj-penguin 1.48s ease-in-out infinite; }
@keyframes ha-traj-penguin {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  20% { transform: translate(-6px, 7px) rotate(6deg) scale(1.10, 0.87); }
  38% { transform: translate(8px, -24px) rotate(-7deg) scale(0.97, 1.12); }
  53% { transform: translate(10px, -16px) rotate(7deg) scale(1.03, 1.06); }
  67% { transform: translate(10px, -24px) rotate(-6deg) scale(0.97, 1.12); }
  81% { transform: translate(3px, 5px) rotate(2deg) scale(1.08, 0.90); }
}

/* 12. Lion: deep breath gather -> mighty King-of-Beasts "GAOO!!" roar shake! */
svg[data-animating] .ha-lion .ha-actor { animation: ha-traj-lion 1.48s ease-in-out infinite; }
@keyframes ha-traj-lion {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  20% { transform: translate(-10px, 6px) rotate(3deg) scale(1.09, 0.88); }
  34% { transform: translate(14px, -16px) rotate(-9deg) scale(1.13, 1.12); }
  45% { transform: translate(16px, -14px) rotate(-5deg) scale(1.10, 1.10); }
  56% { transform: translate(15px, -17px) rotate(-10deg) scale(1.14, 1.13); }
  68% { transform: translate(16px, -14px) rotate(-6deg) scale(1.11, 1.11); }
  81% { transform: translate(3px, 4px) rotate(1deg) scale(1.06, 0.93); }
}

/* 13. Falcon: high hover climb -> lightning peregrine stoop dive! */
svg[data-animating] .ha-falcon .ha-actor { animation: ha-traj-falcon 1.48s cubic-bezier(.34,0,.2,1) infinite; }
@keyframes ha-traj-falcon {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  22% { transform: translate(-18px, -32px) rotate(-14deg) scale(1.08, 1.08); }
  50% { transform: translate(28px, 16px) rotate(16deg) scale(1.10, 0.94); }
  68% { transform: translate(22px, 4px) rotate(6deg) scale(1.06, 1.00); }
  84% { transform: translate(-4px, -8px) rotate(-4deg) scale(1.02, 1.02); }
}

/* 14. Owl: adorable big head-tilt -> wide wingspan silent soar! */
svg[data-animating] .ha-owl .ha-actor { animation: ha-traj-owl 1.48s ease-in-out infinite; }
@keyframes ha-traj-owl {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  16% { transform: translate(4px, 3px) rotate(10deg) scale(1.05, 0.94); }
  32% { transform: translate(4px, 4px) rotate(13deg) scale(1.06, 0.92); }
  52% { transform: translate(10px, -34px) rotate(-4deg) scale(1.10, 1.10); }
  69% { transform: translate(12px, -26px) rotate(4deg) scale(1.08, 1.08); }
  83% { transform: translate(3px, 4px) rotate(0deg) scale(1.06, 0.93); }
}

/* 15. Whale: deep ocean dive -> surfacing breach & joyful fountain blow! */
svg[data-animating] .ha-whale .ha-actor { animation: ha-traj-whale 1.48s ease-in-out infinite; }
@keyframes ha-traj-whale {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  21% { transform: translate(-10px, 18px) rotate(10deg) scale(1.06, 0.92); }
  46% { transform: translate(12px, -28px) rotate(-10deg) scale(1.09, 1.09); }
  67% { transform: translate(14px, -22px) rotate(-6deg) scale(1.07, 1.07); }
  83% { transform: translate(3px, 6px) rotate(3deg) scale(1.04, 0.95); }
}

/* 16. Dolphin: underwater dive -> sky-high arcing breach jump! */
svg[data-animating] .ha-dolphin .ha-actor { animation: ha-traj-dolphin 1.48s cubic-bezier(.32,0,.22,1) infinite; }
@keyframes ha-traj-dolphin {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  19% { transform: translate(-14px, 18px) rotate(-16deg) scale(1.06, 0.92); }
  45% { transform: translate(16px, -46px) rotate(4deg) scale(1.09, 1.09); }
  66% { transform: translate(28px, -12px) rotate(22deg) scale(1.05, 1.02); }
  81% { transform: translate(6px, 8px) rotate(4deg) scale(1.04, 0.94); }
}

/* 17. Crab: low squat -> fast sideways scuttle & big banzai claw-clack jumps! */
svg[data-animating] .ha-crab .ha-actor { animation: ha-traj-crab 1.48s ease-in-out infinite; }
@keyframes ha-traj-crab {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  18% { transform: translate(-10px, 7px) rotate(-3deg) scale(1.12, 0.85); }
  36% { transform: translate(22px, -24px) rotate(9deg) scale(1.09, 1.09); }
  52% { transform: translate(-14px, -16px) rotate(-9deg) scale(1.08, 1.08); }
  68% { transform: translate(14px, -28px) rotate(6deg) scale(1.10, 1.10); }
  81% { transform: translate(4px, 5px) rotate(0deg) scale(1.10, 0.88); }
}

/* 18. Otter: lifting paws -> popping tall upright into meerkat peek & double curious bob! */
svg[data-animating] .ha-otter .ha-actor { animation: ha-traj-otter 1.48s ease-in-out infinite; }
@keyframes ha-traj-otter {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  18% { transform: translate(-4px, 5px) rotate(-4deg) scale(1.08, 0.90); }
  36% { transform: translate(12px, -16px) rotate(5deg) scale(0.96, 1.10); }
  52% { transform: translate(8px, -10px) rotate(-3deg) scale(0.99, 1.05); }
  67% { transform: translate(14px, -18px) rotate(7deg) scale(0.96, 1.11); }
  81% { transform: translate(3px, 4px) rotate(0deg) scale(1.06, 0.92); }
}

/* 19. Chameleon: rocking way back along twig -> forward lunge & long tongue shot! */
svg[data-animating] .ha-chameleon .ha-actor { animation: ha-traj-chameleon 1.48s cubic-bezier(.32,0,.2,1) infinite; }
@keyframes ha-traj-chameleon {
  0%, 100% { transform: translate(0, 0) rotate(0deg) scale(1, 1); }
  16% { transform: translate(-14px, 5px) rotate(-5deg) scale(1.04, 0.95); }
  32% { transform: translate(-18px, 7px) rotate(-8deg) scale(1.06, 0.93); }
  46% { transform: translate(18px, -8px) rotate(6deg) scale(1.09, 1.06); }
  66% { transform: translate(16px, -6px) rotate(4deg) scale(1.07, 1.05); }
  81% { transform: translate(-3px, 2px) rotate(-2deg) scale(1.02, 0.98); }
}

/* Expressive Shogi Piece Reactions */
svg[data-animating][data-piece-react="hop"] .ha-piece-inner { animation: ha-piece-hop 1.48s ease-in-out infinite; }
svg[data-animating][data-piece-react="bat"] .ha-piece-inner { animation: ha-piece-bat 1.48s ease-in-out infinite; }
svg[data-animating][data-piece-react="bump"] .ha-piece-inner { animation: ha-piece-bump 1.48s ease-in-out infinite; }
svg[data-animating][data-piece-react="toss"] .ha-piece-inner { animation: ha-piece-toss 1.48s ease-in-out infinite; }
svg[data-animating][data-piece-react="tremble"] .ha-piece-inner { animation: ha-piece-tremble 1.48s ease-in-out infinite; }
svg[data-animating][data-piece-react="wind"] .ha-piece-inner { animation: ha-piece-wind 1.48s ease-in-out infinite; }
svg[data-animating][data-piece-react="swell"] .ha-piece-inner { animation: ha-piece-swell 1.48s ease-in-out infinite; }
svg[data-animating][data-piece-react="zap"] .ha-piece-inner { animation: ha-piece-zap 1.48s ease-in-out infinite; }
svg[data-animating][data-piece-react="awe"] .ha-piece-inner { animation: ha-piece-awe 1.48s ease-in-out infinite; }

@keyframes ha-piece-hop {
  0%, 34%, 82%, 100% { transform: translate(0, 0) rotate(0deg); }
  50% { transform: translate(2px, -7px) rotate(4deg); }
  66% { transform: translate(0, 0) rotate(-3deg); }
}
@keyframes ha-piece-bat {
  0%, 42%, 90%, 100% { transform: translate(0, 0) rotate(0deg); }
  54% { transform: translate(9px, -5px) rotate(16deg); }
  68% { transform: translate(3px, 0) rotate(-6deg); }
  80% { transform: translate(1px, 0) rotate(4deg); }
}
@keyframes ha-piece-bump {
  0%, 40%, 90%, 100% { transform: translate(0, 0) rotate(0deg); }
  48% { transform: translate(12px, -6px) rotate(18deg); }
  64% { transform: translate(4px, 0) rotate(-7deg); }
  78% { transform: translate(1px, 0) rotate(4deg); }
}
@keyframes ha-piece-toss {
  0%, 38%, 86%, 100% { transform: translate(0, 0) rotate(0deg); }
  50% { transform: translate(7px, -14px) rotate(12deg); }
  68% { transform: translate(2px, 0) rotate(-4deg); }
}
@keyframes ha-piece-tremble {
  0%, 30%, 76%, 100% { transform: translate(0, 0) rotate(0deg); }
  36%, 52%, 68% { transform: translate(3px, -2px) rotate(5deg); }
  44%, 60% { transform: translate(-2px, -1px) rotate(-4deg); }
}
@keyframes ha-piece-wind {
  0%, 44%, 86%, 100% { transform: translate(0, 0) rotate(0deg); }
  54% { transform: translate(8px, -3px) rotate(13deg); }
  70% { transform: translate(-2px, 0) rotate(-4deg); }
}
@keyframes ha-piece-swell {
  0%, 34%, 86%, 100% { transform: translate(0, 0) rotate(0deg); }
  52% { transform: translate(4px, -9px) rotate(6deg); }
  70% { transform: translate(-1px, 2px) rotate(-3deg); }
}
@keyframes ha-piece-zap {
  0%, 42%, 84%, 100% { transform: translate(0, 0) rotate(0deg); }
  48% { transform: translate(8px, -10px) rotate(12deg); }
  62% { transform: translate(-2px, 0) rotate(-5deg); }
  74% { transform: translate(1px, 0) rotate(3deg); }
}
@keyframes ha-piece-awe {
  0%, 34%, 86%, 100% { transform: translate(0, 0) rotate(0deg); }
  54% { transform: translate(2px, -10px) rotate(4deg); }
}

@media (prefers-reduced-motion: reduce) {
  svg[data-animating] .ha-actor,
  svg[data-animating] .ha-piece-inner,
  svg[data-animating] .ha-f1,
  svg[data-animating] .ha-f2,
  svg[data-animating] .ha-f3 {
    animation: none !important;
  }
}
`;
