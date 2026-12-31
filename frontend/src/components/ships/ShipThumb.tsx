import { useEffect, useState } from 'react';
import { PixelIcon } from '../../pixel-command/PixelIcon';
import { designForHull } from '../../visual/ShipDesignRegistry';
import type { Hull } from '../../types/game';

/** Decorative picture of a hull; the ship icon stands in while it loads and without WebGL. */
export function ShipThumb({ hull }: { hull?: Hull }) {
  const design = designForHull(hull), [picture, setPicture] = useState<{ design: string; src: string }>();
  useEffect(() => {
    if (!design) return;
    let current = true;
    void import('./shipPictures').then(module => module.shipPicture(design)).then(src => { if (current) setPicture({ design, src }); }).catch(() => undefined);
    return () => { current = false; };
  }, [design]);
  return <span className="ship-thumb" aria-hidden="true">{picture && picture.design === design ? <img alt="" src={picture.src} /> : <PixelIcon name="ship" />}</span>;
}
