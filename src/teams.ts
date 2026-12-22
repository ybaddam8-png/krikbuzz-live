import type { Team } from './scoring.js';

// Invented teams and players, so no real cricketer is given made-up numbers.
export const TEAMS: [Team, Team] = [
  {
    name: 'Mumbai Monsoons',
    short: 'MUM',
    players: [
      'Aarav Kulkarni', 'Dev Sawant', 'Ishaan Rane', 'Kabir Merchant', 'Rohan Pednekar', 'Yash Gokhale',
      'Farhan Shaikh', 'Nikhil Tambe', 'Om Jadhav', 'Siddhant More', 'Tejas Bhosle',
    ],
  },
  {
    name: 'Hyderabad Hawks',
    short: 'HYD',
    players: [
      'Arjun Reddy', 'Charan Teja', 'Imran Baig', 'Karthik Rao', 'Manoj Varma', 'Pranav Goud',
      'Rahim Pasha', 'Sai Kiran', 'Tarun Naidu', 'Uday Shankar', 'Vikram Yadav',
    ],
  },
];
