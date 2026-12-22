import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient, PlayerRole, UserRole, MatchStatus, InningsStatus, TossDecision } from '@prisma/client';

const prisma = new PrismaClient();

interface SeedPlayer {
  name: string;
  role: PlayerRole;
  battingStyle: string;
  bowlingStyle?: string;
  jerseyNumber?: number;
  bowlingOrder?: number;
}

interface SeedTeam {
  code: string;
  name: string;
  shortName: string;
  primaryColor: string;
  players: SeedPlayer[];
}

const TEAMS: SeedTeam[] = [
  {
    code: 'IND',
    name: 'India',
    shortName: 'IND',
    primaryColor: '#2563EB',
    players: [
      { name: 'Sanju Samson', role: PlayerRole.WICKET_KEEPER, battingStyle: 'RHB', jerseyNumber: 9 },
      { name: 'Abhishek Sharma', role: PlayerRole.BATTER, battingStyle: 'LHB', jerseyNumber: 4 },
      { name: 'Ishan Kishan', role: PlayerRole.WICKET_KEEPER, battingStyle: 'LHB', jerseyNumber: 32 },
      { name: 'Shreyas Iyer', role: PlayerRole.BATTER, battingStyle: 'RHB', jerseyNumber: 41 },
      { name: 'Tilak Varma', role: PlayerRole.BATTER, battingStyle: 'LHB', jerseyNumber: 72 },
      { name: 'Shivam Dube', role: PlayerRole.ALL_ROUNDER, battingStyle: 'LHB', bowlingStyle: 'RM', jerseyNumber: 25 },
      { name: 'Naman Dhir', role: PlayerRole.ALL_ROUNDER, battingStyle: 'RHB', bowlingStyle: 'RM', jerseyNumber: 18 },
      { name: 'Axar Patel', role: PlayerRole.ALL_ROUNDER, battingStyle: 'LHB', bowlingStyle: 'SLA', jerseyNumber: 20 },
      { name: 'Bhuvneshwar Kumar', role: PlayerRole.BOWLER, battingStyle: 'RHB', bowlingStyle: 'RFM', jerseyNumber: 15 },
      { name: 'Prince Yadav', role: PlayerRole.BOWLER, battingStyle: 'RHB', bowlingStyle: 'RF', jerseyNumber: 48 },
      { name: 'Arshdeep Singh', role: PlayerRole.BOWLER, battingStyle: 'LHB', bowlingStyle: 'LF', jerseyNumber: 2 },
    ],
  },
  {
    code: 'AUS',
    name: 'Australia',
    shortName: 'AUS',
    primaryColor: '#D4A017',
    players: [
      { name: 'Jake Fraser-McGurk', role: PlayerRole.BATTER, battingStyle: 'RHB', jerseyNumber: 21 },
      { name: 'Sam Harper', role: PlayerRole.WICKET_KEEPER, battingStyle: 'RHB', jerseyNumber: 6 },
      { name: 'Mitchell Marsh', role: PlayerRole.ALL_ROUNDER, battingStyle: 'RHB', bowlingStyle: 'RFM', jerseyNumber: 8 },
      { name: 'Nikhil Chaudhary', role: PlayerRole.ALL_ROUNDER, battingStyle: 'RHB', bowlingStyle: 'LB', jerseyNumber: 23 },
      { name: 'Tim David', role: PlayerRole.BATTER, battingStyle: 'RHB', jerseyNumber: 85 },
      { name: 'Lachlan Shaw', role: PlayerRole.BATTER, battingStyle: 'RHB', jerseyNumber: 19 },
      { name: 'Jack Edwards', role: PlayerRole.ALL_ROUNDER, battingStyle: 'RHB', bowlingStyle: 'RFM', jerseyNumber: 24 },
      { name: 'Joel Davies', role: PlayerRole.ALL_ROUNDER, battingStyle: 'LHB', bowlingStyle: 'SLA', jerseyNumber: 19 },
      { name: 'Ben Dwarshuis', role: PlayerRole.BOWLER, battingStyle: 'LHB', bowlingStyle: 'LFM', jerseyNumber: 70 },
      { name: 'Adam Zampa', role: PlayerRole.BOWLER, battingStyle: 'RHB', bowlingStyle: 'LB', jerseyNumber: 88 },
      { name: 'Riley Meredith', role: PlayerRole.BOWLER, battingStyle: 'RHB', bowlingStyle: 'RF', jerseyNumber: 22 },
    ],
  },
  {
    code: 'ENG',
    name: 'England',
    shortName: 'ENG',
    primaryColor: '#C93D1F',
    players: [
      { name: 'Phil Salt', role: PlayerRole.WICKET_KEEPER, battingStyle: 'RHB', jerseyNumber: 61 },
      { name: 'Jos Buttler', role: PlayerRole.WICKET_KEEPER, battingStyle: 'RHB', jerseyNumber: 63 },
      { name: 'Will Jacks', role: PlayerRole.ALL_ROUNDER, battingStyle: 'RHB', bowlingStyle: 'OB', jerseyNumber: 22 },
      { name: 'Jonny Bairstow', role: PlayerRole.BATTER, battingStyle: 'RHB', jerseyNumber: 51 },
      { name: 'Harry Brook', role: PlayerRole.BATTER, battingStyle: 'RHB', jerseyNumber: 88 },
      { name: 'Moeen Ali', role: PlayerRole.ALL_ROUNDER, battingStyle: 'LHB', bowlingStyle: 'OB', jerseyNumber: 18 },
      { name: 'Liam Livingstone', role: PlayerRole.ALL_ROUNDER, battingStyle: 'RHB', bowlingStyle: 'LB', jerseyNumber: 23 },
      { name: 'Sam Curran', role: PlayerRole.ALL_ROUNDER, battingStyle: 'LHB', bowlingStyle: 'LFM', jerseyNumber: 58 },
      { name: 'Jofra Archer', role: PlayerRole.BOWLER, battingStyle: 'RHB', bowlingStyle: 'RF', jerseyNumber: 22 },
      { name: 'Adil Rashid', role: PlayerRole.BOWLER, battingStyle: 'RHB', bowlingStyle: 'LB', jerseyNumber: 95 },
      { name: 'Mark Wood', role: PlayerRole.BOWLER, battingStyle: 'RHB', bowlingStyle: 'RF', jerseyNumber: 33 },
    ],
  },
  {
    code: 'SA',
    name: 'South Africa',
    shortName: 'SA',
    primaryColor: '#1E7A46',
    players: [
      { name: 'Quinton de Kock', role: PlayerRole.WICKET_KEEPER, battingStyle: 'LHB', jerseyNumber: 12 },
      { name: 'Reeza Hendricks', role: PlayerRole.BATTER, battingStyle: 'RHB', jerseyNumber: 17 },
      { name: 'Aiden Markram', role: PlayerRole.ALL_ROUNDER, battingStyle: 'RHB', bowlingStyle: 'OB', jerseyNumber: 4 },
      { name: 'Heinrich Klaasen', role: PlayerRole.WICKET_KEEPER, battingStyle: 'RHB', jerseyNumber: 45 },
      { name: 'David Miller', role: PlayerRole.BATTER, battingStyle: 'LHB', jerseyNumber: 10 },
      { name: 'Tristan Stubbs', role: PlayerRole.BATTER, battingStyle: 'RHB', jerseyNumber: 30 },
      { name: 'Marco Jansen', role: PlayerRole.ALL_ROUNDER, battingStyle: 'RHB', bowlingStyle: 'LF', jerseyNumber: 70 },
      { name: 'Keshav Maharaj', role: PlayerRole.BOWLER, battingStyle: 'RHB', bowlingStyle: 'SLA', jerseyNumber: 16 },
      { name: 'Kagiso Rabada', role: PlayerRole.BOWLER, battingStyle: 'LHB', bowlingStyle: 'RF', jerseyNumber: 25 },
      { name: 'Anrich Nortje', role: PlayerRole.BOWLER, battingStyle: 'RHB', bowlingStyle: 'RF', jerseyNumber: 20 },
      { name: 'Tabraiz Shamsi', role: PlayerRole.BOWLER, battingStyle: 'RHB', bowlingStyle: 'LBG', jerseyNumber: 90 },
    ],
  },
];

const BOWLING_ORDER: Record<string, string[]> = {
  IND: ['Bhuvneshwar Kumar', 'Axar Patel', 'Shivam Dube', 'Prince Yadav', 'Arshdeep Singh'],
  AUS: ['Riley Meredith', 'Ben Dwarshuis', 'Adam Zampa', 'Joel Davies', 'Jack Edwards', 'Nikhil Chaudhary'],
};

function getBowlingOrder(teamCode: string, playerName: string): number | null {
  const index = BOWLING_ORDER[teamCode]?.indexOf(playerName) ?? -1;
  return index < 0 ? null : index + 1;
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `Missing required seed environment variable: ${name}. Set it in backend/.env (see .env.example).`,
    );
  }
  return value;
}

async function seedUsers(): Promise<void> {
  const adminEmail = requireEnv('SEED_ADMIN_EMAIL').toLowerCase();
  const adminPassword = requireEnv('SEED_ADMIN_PASSWORD');
  const fanEmail = requireEnv('SEED_FAN_EMAIL').toLowerCase();
  const fanPassword = requireEnv('SEED_FAN_PASSWORD');

  const adminPasswordHash = await bcrypt.hash(adminPassword, 10);
  const fanPasswordHash = await bcrypt.hash(fanPassword, 10);

  await prisma.user.upsert({
    where: { email: adminEmail },
    update: { role: UserRole.ADMIN },
    create: {
      email: adminEmail,
      passwordHash: adminPasswordHash,
      name: 'Krikbuzz Admin',
      role: UserRole.ADMIN,
    },
  });

  await prisma.user.upsert({
    where: { email: fanEmail },
    update: {},
    create: {
      email: fanEmail,
      passwordHash: fanPasswordHash,
      name: 'Demo Fan',
      role: UserRole.USER,
    },
  });

  console.log(`Seeded admin (${adminEmail}) and demo fan (${fanEmail}).`);
}

async function seedTeamsAndPlayers(): Promise<Map<string, { id: string; playerIds: string[] }>> {
  const teamMap = new Map<string, { id: string; playerIds: string[] }>();

  for (const teamData of TEAMS) {
    const team = await prisma.team.upsert({
      where: { code: teamData.code },
      update: {
        name: teamData.name,
        shortName: teamData.shortName,
        primaryColor: teamData.primaryColor,
      },
      create: {
        code: teamData.code,
        name: teamData.name,
        shortName: teamData.shortName,
        primaryColor: teamData.primaryColor,
      },
    });

    const playerIds: string[] = [];
    for (const playerData of teamData.players) {
      const playerId = `${teamData.code.toLowerCase()}-${playerData.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')}`;

      const player = await prisma.player.upsert({
        where: { id: playerId },
        update: {
          name: playerData.name,
          role: playerData.role,
          battingOrder: teamData.players.indexOf(playerData) + 1,
          bowlingOrder: getBowlingOrder(teamData.code, playerData.name),
          battingStyle: playerData.battingStyle,
          bowlingStyle: playerData.bowlingStyle ?? null,
          jerseyNumber: playerData.jerseyNumber,
        },
        create: {
          id: playerId,
          teamId: team.id,
          name: playerData.name,
          role: playerData.role,
          battingOrder: teamData.players.indexOf(playerData) + 1,
          bowlingOrder: getBowlingOrder(teamData.code, playerData.name),
          battingStyle: playerData.battingStyle,
          bowlingStyle: playerData.bowlingStyle ?? null,
          jerseyNumber: playerData.jerseyNumber,
        },
      });
      playerIds.push(player.id);
    }

    teamMap.set(teamData.code, { id: team.id, playerIds });
  }

  console.log(`Seeded ${TEAMS.length} teams and ${TEAMS.length * 11} players.`);
  return teamMap;
}

async function seedDemoMatch(teamMap: Map<string, { id: string; playerIds: string[] }>): Promise<void> {
  const ind = teamMap.get('IND');
  const aus = teamMap.get('AUS');
  const eng = teamMap.get('ENG');
  const sa = teamMap.get('SA');

  if (!ind || !aus || !eng || !sa) {
    throw new Error('Expected IND, AUS, ENG, and SA teams to be seeded.');
  }

  const demoMatch = await prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: {
      id: 'demo',
      title: 'India vs Australia — T20 Simulation',
      venue: 'Wankhede Stadium, Mumbai',
      teamAId: ind.id,
      teamBId: aus.id,
      tossWinnerId: ind.id,
      tossDecision: TossDecision.BAT,
      status: MatchStatus.LIVE,
      edition: 1,
      currentInningsNumber: 1,
      nextSeq: 0,
      isDemo: true,
      simEnabled: true,
      simIntervalMs: Number(process.env.DEMO_SIM_INTERVAL_MS ?? 2500),
      startedAt: new Date(),
    },
  });

  const strikerId = ind.playerIds[0]!;
  const nonStrikerId = ind.playerIds[1]!;
  const ausLineup = TEAMS.find((team) => team.code === 'AUS')!;
  const openingBowlerIndex = ausLineup.players.findIndex((player) => getBowlingOrder('AUS', player.name) === 1);
  const openingBowlerId = aus.playerIds[openingBowlerIndex]!;

  const innings1 = await prisma.innings.upsert({
    where: {
      matchId_edition_inningsNumber: {
        matchId: demoMatch.id,
        edition: 1,
        inningsNumber: 1,
      },
    },
    update: {},
    create: {
      matchId: demoMatch.id,
      edition: 1,
      inningsNumber: 1,
      battingTeamId: ind.id,
      bowlingTeamId: aus.id,
      status: InningsStatus.ACTIVE,
      currentStrikerId: strikerId,
      currentNonStrikerId: nonStrikerId,
      currentBowlerId: openingBowlerId,
    },
  });

  for (const [idx, playerId] of ind.playerIds.entries()) {
    await prisma.battingStats.upsert({
      where: {
        inningsId_playerId: {
          inningsId: innings1.id,
          playerId,
        },
      },
      update: {},
      create: {
        matchId: demoMatch.id,
        inningsId: innings1.id,
        playerId,
        battingOrder: idx + 1,
      },
    });
  }

  await prisma.bowlingStats.upsert({
    where: {
      inningsId_playerId: {
        inningsId: innings1.id,
        playerId: openingBowlerId,
      },
    },
    update: {},
    create: {
      matchId: demoMatch.id,
      inningsId: innings1.id,
      playerId: openingBowlerId,
    },
  });

  // Secondary scheduled match for realistic match list UI in later phases.
  await prisma.match.upsert({
    where: { id: 'eng-vs-sa-t20' },
    update: {},
    create: {
      id: 'eng-vs-sa-t20',
      title: 'England vs South Africa — T20 Showcase',
      venue: "Lord's, London",
      teamAId: eng.id,
      teamBId: sa.id,
      status: MatchStatus.SCHEDULED,
      edition: 1,
      currentInningsNumber: 1,
      nextSeq: 0,
      isDemo: false,
      simEnabled: false,
    },
  });

  console.log('Seeded live match "demo" (with innings 1 initialized) and "eng-vs-sa-t20".');
}

async function main(): Promise<void> {
  await seedUsers();
  const teamMap = await seedTeamsAndPlayers();
  if (process.argv.includes('--reset-demo')) {
    await prisma.match.deleteMany({ where: { id: 'demo' } });
    console.log('Reset the demo match score, delivery history, predictions, and chat.');
  }
  await seedDemoMatch(teamMap);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
