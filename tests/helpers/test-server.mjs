// Servidor para os testes de interface: ciclos e objetivos de exemplo.
process.emitWarning = () => {};
const { createGoals } = await import('../../server/goals.js');
const { createGoalsServer } = await import('../../server/app.js');
const { seed } = await import('../../scripts/exemplos.mjs');

const goals = createGoals(':memory:');
seed(goals);
const server = createGoalsServer({ goals, rateLimit: { limit: 10_000, windowMs: 60_000 } });
server.listen(0, '127.0.0.1', () => console.log(`PORT=${server.address().port}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
