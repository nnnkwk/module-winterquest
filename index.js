import 'dotenv/config';
import {
  Client,
  GatewayIntentBits,
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from 'discord.js';
import Database from 'better-sqlite3';

const COINS_PER_CORRECT = 10;
const XP_PER_CORRECT = 20;
const PERFECT_BONUS_COINS = 50;
const PERFECT_BONUS_XP = 100;
const QUESTION_TIMEOUT = 30;

const QUESTIONS = [
  ['В какой стране появилась традиция украшать новогоднюю ёлку?', ['Германия', 'Франция', 'Италия', 'Англия'], 'Германия'],
  ['Как зовут оленя Санта-Клауса с красным носом?', ['Джек', 'Рудольф', 'Олаф', 'Блиц'], 'Рудольф'],
  ['Сколько ударов курантов обычно отсчитывают в новогоднюю ночь?', ['10', '11', '12', '13'], '12'],
  ['Какой месяц был первым в древнеримском календаре до реформы?', ['Январь', 'Март', 'Сентябрь', 'Декабрь'], 'Март'],
  ['В какой стране едят 12 виноградин под бой курантов?', ['Италия', 'Испания', 'Франция', 'Португалия'], 'Испания'],
  ['Как называется традиционная новогодняя песня, известная во всём мире?', ['Jingle Bells', 'Auld Lang Syne', 'Last Christmas', 'Silent Night'], 'Auld Lang Syne'],
  ['Как зовут главного героя мультфильма «Гринч — похититель Рождества»?', ['Скрудж', 'Гринч', 'Шрек', 'Джек Фрост'], 'Гринч'],
  ['Какой город считается родиной Деда Мороза в России?', ['Москва', 'Великий Устюг', 'Санкт-Петербург', 'Казань'], 'Великий Устюг'],
  ['Какой символ наступающего 2027 года по китайскому календарю?', ['Тигр', 'Коза (Овца)', 'Лошадь', 'Дракон'], 'Коза (Овца)'],
  ['Сколько дней в високосном году?', ['364', '365', '366', '367'], '366'],
];
const LETTERS = ['А', 'Б', 'В', 'Г'];

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const db = new Database('winterquest.db');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (user_id TEXT PRIMARY KEY, coins INTEGER DEFAULT 0, xp INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS attempts (guild_id TEXT, user_id TEXT, score INTEGER, ts INTEGER, PRIMARY KEY (guild_id, user_id));
`);

const hasPlayed = (g, u) => !!db.prepare('SELECT 1 FROM attempts WHERE guild_id=? AND user_id=?').get(g, u);
const startAttempt = (g, u) =>
  db.prepare('INSERT OR REPLACE INTO attempts VALUES (?, ?, 0, ?)').run(g, u, Math.floor(Date.now() / 1000));
const finishAttempt = (g, u, score) =>
  db.prepare('UPDATE attempts SET score=? WHERE guild_id=? AND user_id=?').run(score, g, u);
const getBalance = (u) => db.prepare('SELECT coins, xp FROM users WHERE user_id=?').get(u) ?? { coins: 0, xp: 0 };

function addRewards(userId, coins, xp) {
  db.prepare('INSERT OR IGNORE INTO users (user_id) VALUES (?)').run(userId);
  db.prepare('UPDATE users SET coins = coins + ?, xp = xp + ? WHERE user_id=?').run(coins, xp, userId);
}

const commands = [
  new SlashCommandBuilder()
    .setName('winterquest')
    .setDescription('❄️ Новогодняя викторина: выиграй монетки и опыт!')
    .setDMPermission(false),
  new SlashCommandBuilder().setName('balance').setDescription('Твои монеты и опыт'),
  new SlashCommandBuilder()
    .setName('winterquest_reset')
    .setDescription('Сбросить попытку участника (админ)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addUserOption((o) => o.setName('member').setDescription('Участник').setRequired(true)),
].map((c) => c.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once('clientReady', async () => {
  await client.application.commands.set(commands);
  console.log(`Бот запущен как ${client.user.tag}`);
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'balance') {
    const { coins, xp } = getBalance(interaction.user.id);
    return interaction.reply({
      content: `💰 Монеты: **${coins}**\n✨ Опыт: **${xp}**`,
      flags: MessageFlags.Ephemeral,
    });
  }

  if (interaction.commandName === 'winterquest_reset') {
    const member = interaction.options.getUser('member');
    db.prepare('DELETE FROM attempts WHERE guild_id=? AND user_id=?').run(interaction.guildId, member.id);
    return interaction.reply({ content: `Попытка ${member} сброшена.`, flags: MessageFlags.Ephemeral });
  }

  if (interaction.commandName === 'winterquest') {
    await runQuiz(interaction);
  }
});

async function runQuiz(interaction) {
  const gid = interaction.guildId;
  const uid = interaction.user.id;

  if (hasPlayed(gid, uid)) {
    return interaction.reply({
      content: '🎄 Ты уже прошёл(а) викторину в этом году!',
      flags: MessageFlags.Ephemeral,
    });
  }

  startAttempt(gid, uid);

  await interaction.reply({
    content: `❄️ **WinterQuest начался!** ${QUESTIONS.length} вопросов, на каждый — ${QUESTION_TIMEOUT} сек.`,
    flags: MessageFlags.Ephemeral,
  });

  let score = 0;
  const questions = shuffle(QUESTIONS);

  for (let i = 0; i < questions.length; i++) {
    const [text, rawOptions, correct] = questions[i];
    const options = shuffle(rawOptions);

    const embed = new EmbedBuilder()
      .setTitle(`Вопрос ${i + 1}/${questions.length}`)
      .setDescription(text)
      .setColor(0x3498db);

    const row = new ActionRowBuilder().addComponents(
      options.map((opt, idx) =>
        new ButtonBuilder()
          .setCustomId(`ans_${idx}`)
          .setLabel(`${LETTERS[idx]}) ${opt}`)
          .setStyle(ButtonStyle.Primary),
      ),
    );

    const msg = await interaction.followUp({
      embeds: [embed],
      components: [row],
      flags: MessageFlags.Ephemeral,
    });

    try {
      const click = await msg.awaitMessageComponent({
        filter: (c) => c.user.id === uid,
        time: QUESTION_TIMEOUT * 1000,
      });
      const chosen = options[Number(click.customId.split('_')[1])];
      const ok = chosen === correct;
      if (ok) score++;

      const result = ok
        ? new EmbedBuilder().setTitle('✅ Верно!').setColor(0x2ecc71)
        : new EmbedBuilder()
            .setTitle('❌ Неверно')
            .setDescription(`Правильный ответ: **${correct}**`)
            .setColor(0xe74c3c);
      await click.update({ embeds: [result], components: [] });
    } catch {
      const timeout = new EmbedBuilder()
        .setTitle('⏰ Время вышло')
        .setDescription(`Правильный ответ: **${correct}**`)
        .setColor(0xe67e22);
      await interaction.webhook.editMessage(msg.id, { embeds: [timeout], components: [] }).catch(() => {});
    }
  }

  let coins = score * COINS_PER_CORRECT;
  let xp = score * XP_PER_CORRECT;
  const perfect = score === questions.length;
  if (perfect) {
    coins += PERFECT_BONUS_COINS;
    xp += PERFECT_BONUS_XP;
  }

  finishAttempt(gid, uid, score);
  addRewards(uid, coins, xp);

  const final = new EmbedBuilder()
    .setTitle('🎁 Викторина завершена!')
    .setDescription(
      `Правильных ответов: **${score}/${questions.length}**\n💰 Монеты: **+${coins}**\n✨ Опыт: **+${xp}**`,
    )
    .setColor(0xf1c40f);
  if (perfect) final.setFooter({ text: 'Идеальный результат! Бонус начислен 🎉' });

  await interaction.followUp({ embeds: [final], flags: MessageFlags.Ephemeral });
}

client.login(process.env.DISCORD_TOKEN);
