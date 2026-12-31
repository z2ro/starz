import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
const renderer = vi.hoisted(() => ({ construct: vi.fn(), start: vi.fn(), setSelection: vi.fn(), setCamera: vi.fn(), dispose: vi.fn() }));
vi.mock('../frontend/src/shipgeometrylab/ShipLabRenderer', () => ({ ShipLabRenderer: class { constructor() { renderer.construct(); } start = renderer.start; setSelection = renderer.setSelection; setCamera = renderer.setCamera; dispose = renderer.dispose; } }));
import { ShipPreview } from '../frontend/src/components/ships/ShipPreview';
import type { Hull } from '../frontend/src/types/game';
import Scene from '../frontend/src/components/ships/ShipPreviewScene';
const noWebGL = 'Modelo 3D indisponível: o navegador está sem WebGL. Os dados e as ordens continuam funcionando.';
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it('retains one renderer through model changes and releases it on unmount', () => {
  const view = render(<Scene design="horizon" />); view.rerender(<Scene design="atlas" />);
  expect(renderer.construct).toHaveBeenCalledTimes(1); expect(renderer.setSelection).toHaveBeenLastCalledWith('atlas');
  fireEvent.click(screen.getByRole('button', { name: 'Popa' })); expect(renderer.setCamera).toHaveBeenLastCalledWith('Rear');
  view.unmount(); expect(renderer.dispose).toHaveBeenCalledTimes(1);
});
it('degrades explicitly when WebGL cannot initialize', () => {
  renderer.construct.mockImplementationOnce(() => { throw new Error('No WebGL'); }); render(<Scene design="vanguard" />);
  expect(screen.getByRole('status')).toHaveTextContent(noWebGL);
});
it('says the same words when the 3D context is lost', () => {
  renderer.start.mockImplementationOnce(() => { document.querySelector('.naval-canvas')!.append(document.createElement('canvas')); });
  render(<Scene design="horizon" />); expect(screen.queryByRole('status')).toBeNull();
  fireEvent(document.querySelector('.naval-canvas canvas')!, new Event('webglcontextlost', { cancelable: true }));
  expect(screen.getByRole('status')).toHaveTextContent(noWebGL); expect(renderer.dispose).toHaveBeenCalledTimes(1);
});
// jsdom has no WebGL. That the message leaves the name of the ship free was checked in Chromium.
it('says in Portuguese that the browser has no WebGL, without opening the scene', async () => {
  render(<ShipPreview hull={{ id: 'scout_hull', name: 'Horizon', classification: 'corvette', role: 'exploration' } as Hull} />);
  expect(await screen.findByText(/Modelo 3D indisponível: o navegador está sem WebGL/)).toHaveAttribute('role', 'status');
  expect(screen.queryByText(/Preview/)).toBeNull(); expect(renderer.construct).not.toHaveBeenCalled();
});
