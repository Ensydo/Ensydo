import type { Component } from 'svelte';
import Baby from '@lucide/svelte/icons/baby';
import Book from '@lucide/svelte/icons/book-open';
import Briefcase from '@lucide/svelte/icons/briefcase';
import Calendar from '@lucide/svelte/icons/calendar';
import Camera from '@lucide/svelte/icons/camera';
import Car from '@lucide/svelte/icons/car';
import Code from '@lucide/svelte/icons/code';
import Coffee from '@lucide/svelte/icons/coffee';
import Dog from '@lucide/svelte/icons/dog';
import Dumbbell from '@lucide/svelte/icons/dumbbell';
import Film from '@lucide/svelte/icons/film';
import Flag from '@lucide/svelte/icons/flag';
import Folder from '@lucide/svelte/icons/folder';
import Gamepad from '@lucide/svelte/icons/gamepad-2';
import Gift from '@lucide/svelte/icons/gift';
import GraduationCap from '@lucide/svelte/icons/graduation-cap';
import Heart from '@lucide/svelte/icons/heart';
import Home from '@lucide/svelte/icons/house';
import Inbox from '@lucide/svelte/icons/inbox';
import Layers from '@lucide/svelte/icons/layers';
import NotebookPen from '@lucide/svelte/icons/notebook-pen';
import SquareKanban from '@lucide/svelte/icons/square-kanban';
import Leaf from '@lucide/svelte/icons/leaf';
import Lightbulb from '@lucide/svelte/icons/lightbulb';
import List from '@lucide/svelte/icons/list';
import EighthNotes from '@lucide/svelte/icons/eighth-notes';
import Plane from '@lucide/svelte/icons/plane';
import ShoppingCart from '@lucide/svelte/icons/shopping-cart';
import Star from '@lucide/svelte/icons/star';
import Users from '@lucide/svelte/icons/users';
import Utensils from '@lucide/svelte/icons/utensils';
import Wallet from '@lucide/svelte/icons/wallet';
import Wrench from '@lucide/svelte/icons/wrench';

/** Icons to choose from for a list, by Lucide name. */
export const LIST_ICONS: Record<string, Component> = {
  list: List,
  inbox: Inbox,
  briefcase: Briefcase,
  house: Home,
  'shopping-cart': ShoppingCart,
  heart: Heart,
  star: Star,
  flag: Flag,
  folder: Folder,
  calendar: Calendar,
  'book-open': Book,
  'graduation-cap': GraduationCap,
  lightbulb: Lightbulb,
  code: Code,
  wrench: Wrench,
  wallet: Wallet,
  gift: Gift,
  plane: Plane,
  car: Car,
  dumbbell: Dumbbell,
  utensils: Utensils,
  coffee: Coffee,
  'eighth-notes': EighthNotes,
  film: Film,
  'gamepad-2': Gamepad,
  camera: Camera,
  users: Users,
  baby: Baby,
  dog: Dog,
  leaf: Leaf,
};

/**
 * The icons new areas, boards and notebooks start with (AdH2mvz4): bundled too, so their rows
 * don't wait for the full icon set, but not offered among the picker's popular ones.
 */
export const AREA_ICON = 'lucide:layers';
export const BOARD_ICON = 'lucide:square-kanban';
export const NOTEBOOK_ICON = 'lucide:notebook-pen';
export const BUNDLED_ICONS: Record<string, Component> = {
  ...LIST_ICONS,
  // Its name before Lucide renamed it, which lists made before have stored
  music: EighthNotes,
  layers: Layers,
  'square-kanban': SquareKanban,
  'notebook-pen': NotebookPen,
};
