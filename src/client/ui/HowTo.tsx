import type { ReactNode } from 'react';
import type { IconName } from '../game/art';
import { Icon, Logo } from './common';

const Step = ({ icon, color, title, children }: { icon: IconName; color: string; title: string; children: ReactNode }) => (
  <div className="card pad row gap12" style={{ alignItems: 'flex-start' }}>
    <div style={{ width: 46, height: 46, borderRadius: 14, background: `${color}22`, border: `1px solid ${color}66`, display: 'grid', placeItems: 'center', flex: 'none' }}>
      <Icon name={icon} size={26} color={color} />
    </div>
    <div className="grow">
      <div className="display" style={{ fontSize: 16 }}>
        {title}
      </div>
      <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.45, color: '#DCDDF5', marginTop: 3 }}>{children}</div>
    </div>
  </div>
);

export const HowTo = ({ cta, onDone, onBootcamp }: { cta: string; onDone: () => void; onBootcamp?: () => void }) => (
  <div className="screen">
    <div className="page">
      <Logo small />
      <div className="display" style={{ fontSize: 26 }}>
        You vs 99 trained bots
      </div>
      <div className="muted" style={{ fontSize: 13.5, fontWeight: 600, marginTop: -6 }}>
        One island a day. Be the last one standing.
      </div>
      {onBootcamp && (
        <button className="btn gold tall" onClick={onBootcamp}>
          <span style={{ fontSize: 19 }}>🎓 NEW HERE? TRY BOOT CAMP FIRST</span>
          <span className="sub">2 minutes, step by step · +200 XP</span>
        </button>
      )}
      <Step icon="plane" color="#9fd2ff" title="1 · Jump">
        A cargo plane crosses the island. Tap <b>JUMP</b> when you like the spot, then steer down. Towns under the flight path are crowded.
      </Step>
      <Step icon="rifle" color="#8dff8a" title="2 · Loot fast">
        You land with a pistol. Grab better guns (SMG, shotgun, assault rifle, sniper), vests, bandages and medkits. Supply drops with red smoke hold the best gear.
      </Step>
      <Step icon="target" color="#ff8a8a" title="3 · Fight">
        Hold <b>FIRE</b> to shoot the nearest enemy, or drag it to aim by hand. Keep moving: a moving target is harder to hit. Your blue shield recharges when you break away.
      </Step>
      <Step icon="skull" color="#ffd23f" title="You don't have to kill all 99">
        The bots fight each other too, and the storm, lightning and traps take people out. Watch the kill feed and the ALIVE counter. You win by being the <b>last one alive</b>, however many kills you get.
      </Step>
      <Step icon="bolt" color="#ffe36b" title="4 · Survive the island">
        The storm closes six times. Lightning hunts you (a red circle means move!), bear traps hide near houses, and if you stand still for 10 seconds the bots find you.
      </Step>
      <Step icon="crouch" color="#8ff0b0" title="5 · Hide and sneak">
        Crouch in a bush and bots walking past won't see you, and you can hide there for longer than 10 seconds. Shooting gives you away, so pick your moment.
      </Step>
      <Step icon="frag" color="#ff9a52" title="6 · Grenades">
        Tap the grenade button to throw at whoever you're fighting, or drag it to aim. Frags flush people out of cover; smoke blocks their view while you heal or run. When one lands near you, get away from it!
      </Step>
      <Step icon="eye" color="#cfd6ff" title="7 · After you fall">
        See who got you and how much health they had left. Then watch the rest of the match at double speed, or go straight to your results.
      </Step>
      <Step icon="trap" color="#ffb020" title="8 · Plant your trap">
        You carry one trap per drop. The first 60 traps planted each day hide on <b>everyone's</b> island. See how many Redditors you caught.
      </Step>
      <Step icon="person" color="#ff9ad5" title="9 · Redditors on your island">
        Flags mark where today's Redditors fell, with how they went down. Yesterday's champion stands as a statue in the middle of the island.
      </Step>
      <Step icon="target" color="#8ff0b0" title="10 · Missions, levels and style">
        Three new missions every day. They give XP, and so do ranked drops. Your level shows on your flair and unlocks outfits, hats and parachutes.
      </Step>
      <Step icon="eye" color="#ff9ad5" title="NEW · The 3D view">
        Switch the camera to <b>3D</b> on the home screen to play from behind your soldier. Drag the left side to move and the right side to look around. Hold FIRE and the camera swings onto an enemy in front of you. Red arrows at the edge warn you about bots coming from behind.
      </Step>
      <Step icon="crown" color="#ffc83d" title="11 · Every day">
        A new island at 00:00 UTC. 3 ranked drops a day and your best counts. Comment your card in the results thread, keep your streak, and win a crown.
      </Step>
      <button className="btn primary" style={{ minHeight: 56, fontSize: 19, letterSpacing: 1 }} onClick={onDone}>
        {cta}
      </button>
    </div>
  </div>
);
