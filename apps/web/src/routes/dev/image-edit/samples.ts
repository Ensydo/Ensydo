/**
 * The image editor lab's made-up pictures, drawn here so the lab needs no files: a phone
 * screenshot with details worth blurring, and a landscape photo worth cropping.
 */

export interface Sample {
  name: string;
  type: string;
  blob: Blob;
}

const toBlob = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), type, 0.9),
  );

function screenshot(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 2160;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f4f5';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#18181b';
  g.font = '600 40px system-ui, sans-serif';
  g.fillText('9:41', 60, 80);
  g.fillStyle = '#4f46e5';
  g.fillRect(0, 120, c.width, 220);
  g.fillStyle = '#fff';
  g.font = '700 64px system-ui, sans-serif';
  g.fillText('Order confirmed', 60, 260);
  const card = (y: number, h: number) => {
    g.fillStyle = '#fff';
    g.beginPath();
    g.roundRect(48, y, c.width - 96, h, 32);
    g.fill();
  };
  const line = (text: string, y: number, size = 44, color = '#18181b', weight = 400) => {
    g.fillStyle = color;
    g.font = `${weight} ${size}px system-ui, sans-serif`;
    g.fillText(text, 96, y);
  };
  card(400, 420);
  line('Order #4821-7730', 490, 48, '#18181b', 600);
  line('Kitchen tap cartridge (2×)', 580);
  line('Plumber’s tape', 660);
  line('Total  €34.90', 770, 48, '#18181b', 700);
  card(870, 360);
  line('Paid with', 950, 40, '#71717a');
  line('VISA  •••• •••• •••• 4821', 1030, 48, '#18181b', 600);
  line('Christina Muster', 1110);
  line('Exp 08/29', 1180, 40, '#71717a');
  card(1290, 340);
  line('Delivery', 1370, 40, '#71717a');
  line('Lindenstraße 12, 3. OG', 1450);
  line('10969 Berlin', 1520);
  line('Arrives Tue, Nov 4', 1590, 40, '#16a34a', 600);
  g.fillStyle = '#4f46e5';
  g.beginPath();
  g.roundRect(48, 1760, c.width - 96, 140, 70);
  g.fill();
  g.fillStyle = '#fff';
  g.font = '600 48px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText('Track parcel', c.width / 2, 1848);
  return c;
}

function photo(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 2400;
  c.height = 1800;
  const g = c.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, c.height * 0.7);
  sky.addColorStop(0, '#1e3a8a');
  sky.addColorStop(0.55, '#f97316');
  sky.addColorStop(1, '#fde68a');
  g.fillStyle = sky;
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff7d6';
  g.beginPath();
  g.arc(1650, 980, 150, 0, Math.PI * 2);
  g.fill();
  const hill = (y: number, amp: number, color: string, phase: number) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, c.height);
    for (let x = 0; x <= c.width; x += 40)
      g.lineTo(x, y + Math.sin(x / 260 + phase) * amp + Math.sin(x / 90 + phase) * amp * 0.2);
    g.lineTo(c.width, c.height);
    g.fill();
  };
  hill(1150, 70, '#7c2d12', 0);
  hill(1300, 60, '#431407', 2);
  hill(1480, 40, '#1c0a03', 4);
  // A tree, to have something to point at
  g.fillStyle = '#0c0502';
  g.fillRect(560, 1180, 26, 260);
  g.beginPath();
  g.arc(573, 1150, 110, 0, Math.PI * 2);
  g.fill();
  return c;
}

export async function samples(): Promise<Sample[]> {
  return [
    { name: 'IMG_2041.jpg', type: 'image/jpeg', blob: await toBlob(photo(), 'image/jpeg') },
    {
      name: 'Screenshot_order.png',
      type: 'image/png',
      blob: await toBlob(screenshot(), 'image/png'),
    },
  ];
}
