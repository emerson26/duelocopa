"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";

type Questao = {
  id: number;
  enunciado: string;
  gabarito: string;
  explicacao: string;
};

type ResultadoQuestao = {
  questaoId: number;
  acertou: boolean;
  tempo_ms: number;
};

// O oponente agora é a "sombra" de um jogador do ranking: apenas nome + pontuação-alvo
type Oponente = {
  nome: string;
  pontuacao: number;
};

type Fase = "carregando" | "inicio" | "jogando" | "resultado" | "ranking";
type FaseRound = "ativo" | "resolvendo";
type Feedback = "certo" | "errou" | null;

// Linha consolidada do ranking: um nome único com sua maior pontuação
type RankingEntry = {
  nome: string;
  pontuacao: number;
};

const TEMPO_MS = 30_000;
const TOTAL_DESEJADO = 10;
const RESOLUCAO_ROUND_MS = 1_500;

// Oponente usado quando o ranking ainda está vazio (primeira partida)
const OPONENTE_PADRAO: Oponente = { nome: "Estreante", pontuacao: 500 };

function embaralhar<T>(lista: T[]): T[] {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

// Pontuação absoluta da questão: acerto vale 100 + bônus por velocidade; erro/timeout vale 0
function calcularPontos(acertou: boolean, tempo_ms: number): number {
  if (!acertou) return 0;
  const tempoRestante = Math.max(0, TEMPO_MS - tempo_ms);
  return Math.round(100 + tempoRestante / 1500);
}

export default function DueloSombra() {
  const [fase, setFase] = useState<Fase>("carregando");
  const [oponente, setOponente] = useState<Oponente | null>(null);
  const [questoes, setQuestoes] = useState<Questao[]>([]);
  const [totalPartida, setTotalPartida] = useState(TOTAL_DESEJADO);
  const [indice, setIndice] = useState(0);
  const [segundos, setSegundos] = useState(30);
  const [resultados, setResultados] = useState<ResultadoQuestao[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [faseRound, setFaseRound] = useState<FaseRound>("ativo");
  const [partidaEncerrada, setPartidaEncerrada] = useState(false);

  // Pontuação absoluta do jogador — é o placar principal da corrida contra a sombra
  const [pontuacaoTotal, setPontuacaoTotal] = useState(0);

  // Estado do formulário de ranking na tela de resultado
  const [nomeGuerra, setNomeGuerra] = useState("");
  const [salvandoRanking, setSalvandoRanking] = useState(false);
  const [rankingSalvo, setRankingSalvo] = useState(false);
  const [erroRanking, setErroRanking] = useState<string | null>(null);

  // Estado da tela de ranking
  const [ranking, setRanking] = useState<RankingEntry[]>([]);
  const [carregandoRanking, setCarregandoRanking] = useState(false);
  const [erroCarregarRanking, setErroCarregarRanking] = useState<string | null>(
    null,
  );
  // Nome com que o jogador acabou de salvar — usado para destacá-lo na lista
  const [nomeRankingSalvo, setNomeRankingSalvo] = useState("");

  const inicioRef = useRef(0);
  const respondidoRef = useRef(false);
  const partidaEncerradaRef = useRef(false);
  const transicaoQuestaoRef = useRef(false);
  const questoesRef = useRef(questoes);
  const indiceRef = useRef(indice);
  const totalPartidaRef = useRef(totalPartida);
  // Garante que a partida inicial só dispara uma vez (mesmo no double-invoke do dev)
  const iniciouRef = useRef(false);

  questoesRef.current = questoes;
  indiceRef.current = indice;
  totalPartidaRef.current = totalPartida;

  const encerrarPartida = useCallback(() => {
    partidaEncerradaRef.current = true;
    respondidoRef.current = true;
    transicaoQuestaoRef.current = true;
    setPartidaEncerrada(true);
    setFase("resultado");
  }, []);

  // Único ponto que incrementa o índice — idempotente por transicaoQuestaoRef
  const concluirQuestaoEAvancar = useCallback(() => {
    if (transicaoQuestaoRef.current || partidaEncerradaRef.current) return;
    transicaoQuestaoRef.current = true;

    setFeedback(null);

    const idx = indiceRef.current;
    const proximo = idx + 1;
    console.log(
      `[Duelo] Round ${idx + 1} resolvido. Próximo índice: ${proximo}`,
    );

    if (proximo >= totalPartidaRef.current) {
      encerrarPartida();
      return;
    }
    setFaseRound("ativo");
    setIndice(proximo);
  }, [encerrarPartida]);

  const resolverRound = useCallback(
    (resposta: "C" | "E" | null) => {
      if (respondidoRef.current || partidaEncerradaRef.current) return;
      respondidoRef.current = true;
      setFaseRound("resolvendo");

      const questao = questoesRef.current[indiceRef.current];
      if (!questao) {
        encerrarPartida();
        return;
      }

      const tempo_ms =
        resposta === null ? TEMPO_MS : Date.now() - inicioRef.current;
      const acertou = resposta !== null && resposta === questao.gabarito;

      setFeedback(acertou ? "certo" : "errou");

      setResultados((prev) => [
        ...prev,
        { questaoId: questao.id, acertou, tempo_ms },
      ]);

      // Acumula a pontuação absoluta do jogador (placar da corrida)
      const pontosQuestao = calcularPontos(acertou, tempo_ms);
      setPontuacaoTotal((prev) => prev + pontosQuestao);

      setTimeout(() => {
        if (partidaEncerradaRef.current) return;
        concluirQuestaoEAvancar();
      }, RESOLUCAO_ROUND_MS);
    },
    [encerrarPartida, concluirQuestaoEAvancar],
  );

  // Inicia uma partida contra a sombra do oponente recebido
  const iniciarPartida = useCallback(async (op: Oponente) => {
    setOponente(op);
    setFase("carregando");
    setIndice(0);
    setSegundos(30);
    setResultados([]);
    setErro(null);
    setFeedback(null);
    setPontuacaoTotal(0);
    setFaseRound("ativo");
    setPartidaEncerrada(false);
    setSalvandoRanking(false);
    setRankingSalvo(false);
    setErroRanking(null);
    transicaoQuestaoRef.current = false;
    respondidoRef.current = false;
    partidaEncerradaRef.current = false;

    const { data, error } = await supabase
      .from("questoes")
      .select("id, enunciado, gabarito, explicacao")
      .eq("apta_duelo", true)
      .eq("categoria", "copa")
      .limit(100);

    if (error) {
      setErro(error.message);
      return;
    }
    if (!data?.length) {
      setErro("Nenhuma questão disponível para duelo.");
      return;
    }

    const embaralhadas = embaralhar(data);
    const total = Math.min(TOTAL_DESEJADO, embaralhadas.length);
    console.log(
      `[Duelo] Questões de Copa retornadas: ${data.length}, usando ${total} contra ${op.nome} (${op.pontuacao} pts)`,
    );

    setTotalPartida(total);
    setQuestoes(embaralhadas.slice(0, total));
    // Para na tela de início: o cronômetro só começa após o clique em COMEÇAR
    setFase("inicio");
  }, []);

  // Sai da tela de início e começa de fato a partida (dispara o cronômetro)
  const comecarPartida = useCallback(() => {
    transicaoQuestaoRef.current = false;
    respondidoRef.current = false;
    partidaEncerradaRef.current = false;
    setIndice(0);
    setFaseRound("ativo");
    setFase("jogando");
  }, []);

  // Busca todas as linhas de ranking_copa, consolida por nome mantendo
  // apenas a MAIOR pontuação de cada um, ordena e devolve os 10 primeiros
  const carregarRanking = useCallback(async (): Promise<RankingEntry[]> => {
    setCarregandoRanking(true);
    setErroCarregarRanking(null);

    const { data, error } = await supabase
      .from("ranking_copa")
      .select("nome, pontuacao");

    setCarregandoRanking(false);

    if (error) {
      setErroCarregarRanking("Não foi possível carregar o ranking.");
      return [];
    }

    // Mantém a melhor pontuação por nome (elimina duplicados, "melhor partida vale")
    const melhorPorNome = new Map<string, number>();
    for (const linha of data ?? []) {
      const nome = String(linha.nome ?? "").trim();
      if (!nome) continue;
      const pontos = Number(linha.pontuacao) || 0;
      const atual = melhorPorNome.get(nome);
      if (atual === undefined || pontos > atual) {
        melhorPorNome.set(nome, pontos);
      }
    }

    const consolidado = Array.from(melhorPorNome.entries())
      .map(([nome, pontuacao]) => ({ nome, pontuacao }))
      .sort((a, b) => b.pontuacao - a.pontuacao)
      .slice(0, 10);

    setRanking(consolidado);
    return consolidado;
  }, []);

  // "JOGAR DE NOVO" sem alvo escolhido: enfrenta o chefão (1º do ranking)
  // ou o oponente padrão se o ranking estiver vazio
  const jogarComPadrao = useCallback(async () => {
    const lista = await carregarRanking();
    const chefao = lista[0];
    const op: Oponente = chefao
      ? { nome: chefao.nome, pontuacao: chefao.pontuacao }
      : OPONENTE_PADRAO;
    await iniciarPartida(op);
  }, [carregarRanking, iniciarPartida]);

  // Clique em "DESAFIAR [nome]" no ranking: enfrenta a sombra daquele jogador
  const desafiar = useCallback(
    (alvo: RankingEntry) => {
      console.log(
        `[Ranking] Desafiar ${alvo.nome} (pontuação ${alvo.pontuacao})`,
      );
      iniciarPartida({ nome: alvo.nome, pontuacao: alvo.pontuacao });
    },
    [iniciarPartida],
  );

  // Acesso ao ranking a partir da tela de resultado, sem precisar salvar
  const verRanking = useCallback(async () => {
    await carregarRanking();
    setFase("ranking");
  }, [carregarRanking]);

  // Insere a pontuação da partida na tabela ranking_copa e, ao salvar,
  // carrega o ranking e transiciona para a tela de classificação
  const salvarRanking = useCallback(async () => {
    const nome = nomeGuerra.trim();
    if (nome.length < 2) {
      setErroRanking("Digite um nome com pelo menos 2 caracteres.");
      return;
    }

    setSalvandoRanking(true);
    setErroRanking(null);

    const { error } = await supabase
      .from("ranking_copa")
      .insert({ nome, pontuacao: pontuacaoTotal });

    if (error) {
      setSalvandoRanking(false);
      setErroRanking("Erro ao salvar, tente de novo");
      return;
    }

    setRankingSalvo(true);
    setNomeRankingSalvo(nome);
    await carregarRanking();
    setSalvandoRanking(false);
    setFase("ranking");
  }, [nomeGuerra, pontuacaoTotal, carregarRanking]);

  // Dispara a primeira partida ao montar o componente
  useEffect(() => {
    if (iniciouRef.current) return;
    iniciouRef.current = true;
    jogarComPadrao();
  }, [jogarComPadrao]);

  // Cronômetro do round (30s) — a sombra não responde, então não há fantasma a sincronizar
  useEffect(() => {
    if (
      fase !== "jogando" ||
      faseRound !== "ativo" ||
      partidaEncerradaRef.current
    )
      return;

    transicaoQuestaoRef.current = false;
    respondidoRef.current = false;
    inicioRef.current = Date.now();
    setSegundos(30);
    setFeedback(null);

    console.log(`[Duelo] Round ${indice + 1} de ${totalPartidaRef.current} iniciado`);

    const tick = setInterval(() => {
      if (partidaEncerradaRef.current || respondidoRef.current) {
        clearInterval(tick);
        return;
      }

      const elapsed = Date.now() - inicioRef.current;
      const restante = Math.ceil((TEMPO_MS - elapsed) / 1000);
      setSegundos(Math.max(0, restante));

      if (restante <= 0) {
        clearInterval(tick);
        resolverRound(null);
      }
    }, 100);

    return () => clearInterval(tick);
  }, [fase, indice, faseRound, resolverRound]);

  // Índice fora da lista — encerra partida em vez de renderizar questão inexistente
  useEffect(() => {
    if (fase !== "jogando" || partidaEncerradaRef.current) return;
    if (questoes.length > 0 && indice >= questoes.length) {
      encerrarPartida();
    }
  }, [fase, indice, questoes.length, encerrarPartida]);

  // Pontuação da sombra sobe gradualmente: a cada round resolvido, soma alvo/total
  const incrementoSombra = oponente ? oponente.pontuacao / (totalPartida || 1) : 0;
  const sombraPontuacao = Math.round(incrementoSombra * resultados.length);
  const jogadorLidera = pontuacaoTotal > sombraPontuacao;
  const sombraLidera = sombraPontuacao > pontuacaoTotal;

  let resultadoDuelo: "vitoria" | "derrota" | "empate" = "empate";
  if (fase === "resultado" && oponente) {
    if (pontuacaoTotal > oponente.pontuacao) resultadoDuelo = "vitoria";
    else if (pontuacaoTotal < oponente.pontuacao) resultadoDuelo = "derrota";
    else resultadoDuelo = "empate";
  }

  const questoesErradas = resultados
    .filter((r) => !r.acertou)
    .map((r) => questoes.find((q) => q.id === r.questaoId))
    .filter((q): q is Questao => q !== undefined);

  const timerUrgente = segundos <= 5;

  if (fase === "carregando") {
    if (erro) {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-zinc-950 px-4">
          <p className="max-w-sm text-center text-red-400">{erro}</p>
          <button
            type="button"
            onClick={jogarComPadrao}
            className="rounded-xl bg-emerald-600 px-6 py-3 text-base font-bold text-white transition hover:bg-emerald-500 active:scale-95"
          >
            TENTAR DE NOVO
          </button>
        </main>
      );
    }
    return (
      <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-4">
        <p className="text-xl text-zinc-300">Preparando duelo...</p>
      </main>
    );
  }

  if (fase === "inicio" && oponente) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-zinc-950 px-4 py-10">
        <div className="flex w-full max-w-lg flex-col items-center gap-8 text-center">
          <h1 className="text-4xl font-black tracking-tight text-amber-300">
            DUELO DA COPA
          </h1>

          {/* O confronto: contra quem é e qual a meta de pontos */}
          <div className="w-full rounded-2xl border-2 border-amber-400 bg-gradient-to-b from-amber-950/40 to-zinc-900 px-6 py-7 shadow-lg shadow-amber-900/30">
            <p className="text-sm font-medium uppercase tracking-wider text-zinc-400">
              Você enfrenta
            </p>
            <p className="mt-1 text-3xl font-black text-white">
              {oponente.nome}
            </p>
            <p className="mt-4 text-xs font-medium uppercase tracking-wider text-amber-400/80">
              Pontuação a bater
            </p>
            <p className="text-5xl font-black tabular-nums text-amber-300">
              {oponente.pontuacao}
            </p>
            <p className="mt-4 text-sm text-zinc-300">
              Seu objetivo: fazer{" "}
              <span className="font-bold text-amber-300">mais pontos</span> que{" "}
              {oponente.nome}.
            </p>
          </div>

          {/* Regra curta e direta */}
          <p className="max-w-md text-sm leading-relaxed text-zinc-400">
            10 questões sobre Copas do Mundo. Responda CERTO ou ERRADO. Quanto
            mais rápido e mais certo, mais pontos. O cronômetro corre — então
            foco!
          </p>

          <button
            type="button"
            onClick={comecarPartida}
            className="w-full rounded-xl bg-emerald-600 px-8 py-6 text-2xl font-black tracking-wide text-white transition hover:bg-emerald-500 active:scale-95"
          >
            COMEÇAR
          </button>
        </div>
      </main>
    );
  }

  if (fase === "ranking") {
    const chefao = ranking[0] ?? null;
    const resto = ranking.slice(1);
    // Posição do jogador no top 10 (-1 se ficou de fora)
    const posicaoJogador = ranking.findIndex(
      (r) => r.nome === nomeRankingSalvo,
    );
    const chefaoEhJogador = chefao?.nome === nomeRankingSalvo;

    return (
      <main className="flex min-h-screen flex-col items-center bg-zinc-950 px-4 py-10">
        <div className="flex w-full max-w-lg flex-col gap-6">
          <div className="text-center">
            <h1 className="text-3xl font-black tracking-tight text-amber-300">
              RANKING DA COPA
            </h1>
            <p className="mt-2 text-sm text-zinc-400">
              A melhor partida de cada soldado. Desafie a sombra de quem quiser.
            </p>
          </div>

          {carregandoRanking && (
            <p className="text-center text-zinc-400">Carregando ranking...</p>
          )}

          {erroCarregarRanking && (
            <div className="rounded-xl border border-red-800 bg-red-950/50 p-4 text-center">
              <p className="text-red-400">{erroCarregarRanking}</p>
              <button
                type="button"
                onClick={carregarRanking}
                className="mt-3 rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-red-500 active:scale-95"
              >
                TENTAR DE NOVO
              </button>
            </div>
          )}

          {!carregandoRanking &&
            !erroCarregarRanking &&
            ranking.length === 0 && (
              <p className="text-center text-zinc-400">
                Ninguém no ranking ainda. Você pode ser o primeiro!
              </p>
            )}

          {/* Chefão — 1º lugar, ponto focal da tela */}
          {chefao && (
            <div
              className={`w-full rounded-2xl border-2 bg-gradient-to-b from-amber-950/50 to-zinc-900 p-6 shadow-lg shadow-amber-900/30 ${
                chefaoEhJogador ? "border-emerald-400" : "border-amber-400"
              }`}
            >
              <div className="flex items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-4">
                  <span className="text-5xl" aria-hidden>
                    👑
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wider text-amber-400/80">
                      Chefão · 1º lugar
                    </p>
                    <p className="flex items-center gap-2 truncate text-2xl font-black text-white">
                      <span className="truncate">{chefao.nome}</span>
                      {chefaoEhJogador && (
                        <span className="shrink-0 rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                          Você
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-3xl font-black tabular-nums text-amber-300">
                      {chefao.pontuacao}
                      <span className="ml-1 text-sm font-medium text-amber-400/70">
                        pts
                      </span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => desafiar(chefao)}
                  className="shrink-0 rounded-xl bg-amber-500 px-4 py-3 text-sm font-black uppercase tracking-wide text-zinc-950 transition hover:bg-amber-400 active:scale-95"
                >
                  Desafiar
                </button>
              </div>
            </div>
          )}

          {/* Lugares 2 a 10 */}
          {resto.length > 0 && (
            <div className="flex flex-col gap-2">
              {resto.map((r, i) => {
                const posicao = i + 2;
                const ehJogador = r.nome === nomeRankingSalvo;
                return (
                  <div
                    key={r.nome}
                    className={`flex items-center gap-3 rounded-xl border p-3 ${
                      ehJogador
                        ? "border-emerald-500 bg-emerald-950/40"
                        : "border-zinc-800 bg-zinc-900/60"
                    }`}
                  >
                    <span className="w-8 shrink-0 text-center text-lg font-black tabular-nums text-zinc-500">
                      {posicao}º
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 truncate font-bold text-white">
                        <span className="truncate">{r.nome}</span>
                        {ehJogador && (
                          <span className="shrink-0 rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                            Você
                          </span>
                        )}
                      </p>
                    </div>
                    <span className="shrink-0 text-lg font-black tabular-nums text-amber-300">
                      {r.pontuacao}
                    </span>
                    <button
                      type="button"
                      onClick={() => desafiar(r)}
                      className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-black uppercase tracking-wide text-zinc-200 transition hover:border-amber-500 hover:text-amber-300 active:scale-95"
                    >
                      Desafiar
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Localização do jogador caso tenha ficado fora do top 10 */}
          {ranking.length > 0 && posicaoJogador === -1 && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-center">
              <p className="text-sm text-zinc-400">
                Sua pontuação de{" "}
                <span className="font-black text-amber-300">
                  {pontuacaoTotal}
                </span>{" "}
                pts ainda não entrou no top 10. Jogue de novo e suba!
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={jogarComPadrao}
            className="mt-2 w-full rounded-xl bg-emerald-600 px-8 py-5 text-xl font-bold text-white transition hover:bg-emerald-500 active:scale-95"
          >
            JOGAR DE NOVO
          </button>
        </div>
      </main>
    );
  }

  if (fase === "resultado" && oponente) {
    const tituloResultado =
      resultadoDuelo === "vitoria"
        ? "VITÓRIA"
        : resultadoDuelo === "derrota"
          ? "DERROTA"
          : "EMPATE";

    const subtituloResultado =
      resultadoDuelo === "vitoria"
        ? `Você superou ${oponente.nome}!`
        : resultadoDuelo === "derrota"
          ? `${oponente.nome} fez mais pontos`
          : `Empate com ${oponente.nome}`;

    const corResultado =
      resultadoDuelo === "vitoria"
        ? "text-emerald-400"
        : resultadoDuelo === "derrota"
          ? "text-red-400"
          : "text-amber-400";

    return (
      <main className="flex min-h-screen flex-col items-center bg-zinc-950 px-4 py-10">
        <div className="flex w-full max-w-lg flex-col items-center gap-8">
          <div className="text-center">
            <h1 className={`text-5xl font-black tracking-tight ${corResultado}`}>
              {tituloResultado}
            </h1>
            <p className="mt-2 text-lg font-semibold text-zinc-300">
              {subtituloResultado}
            </p>
          </div>

          {/* Placar final da corrida: jogador vs sombra */}
          <div className="grid w-full grid-cols-2 gap-3">
            <div
              className={`rounded-xl border p-4 text-center ${
                resultadoDuelo === "vitoria"
                  ? "border-emerald-500 bg-emerald-950/30"
                  : "border-zinc-800 bg-zinc-900/60"
              }`}
            >
              <p className="text-xs font-bold uppercase text-emerald-400">
                🫡 Você
              </p>
              <p className="mt-1 text-4xl font-black tabular-nums text-white">
                {pontuacaoTotal}
              </p>
              <p className="text-xs text-zinc-500">pontos</p>
            </div>
            <div
              className={`rounded-xl border p-4 text-center ${
                resultadoDuelo === "derrota"
                  ? "border-red-500 bg-red-950/30"
                  : "border-zinc-800 bg-zinc-900/60"
              }`}
            >
              <p className="truncate text-xs font-bold uppercase text-violet-400">
                👤 {oponente.nome}
              </p>
              <p className="mt-1 text-4xl font-black tabular-nums text-white">
                {oponente.pontuacao}
              </p>
              <p className="text-xs text-zinc-500">pontos</p>
            </div>
          </div>

          {/* Salvar a pontuação no ranking */}
          <div className="w-full rounded-2xl border border-amber-700/50 bg-amber-950/20 px-6 py-5 text-center">
            {rankingSalvo ? (
              <p className="text-lg font-bold text-emerald-400">
                Pontuação salva! ✓
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-xs font-medium uppercase tracking-wider text-amber-400/80">
                  Entre no ranking
                </p>
                <input
                  type="text"
                  value={nomeGuerra}
                  onChange={(e) => {
                    setNomeGuerra(e.target.value);
                    if (erroRanking) setErroRanking(null);
                  }}
                  maxLength={20}
                  placeholder="Seu nome de guerra"
                  disabled={salvandoRanking}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-center text-white placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={salvarRanking}
                  disabled={salvandoRanking}
                  className="w-full rounded-xl bg-amber-600 px-6 py-3 text-base font-bold text-white transition hover:bg-amber-500 active:scale-95 disabled:opacity-50 disabled:active:scale-100"
                >
                  {salvandoRanking ? "SALVANDO..." : "ENTRAR NO RANKING"}
                </button>
                {erroRanking && (
                  <p className="text-sm font-medium text-red-400">
                    {erroRanking}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Revisão dos erros */}
          <div className="w-full border-t border-zinc-800 pt-6">
            {questoesErradas.length === 0 ? (
              <p className="text-center text-lg font-semibold text-emerald-400">
                Gabaritou, soldado!
              </p>
            ) : (
              <div className="flex flex-col gap-5">
                <h2 className="text-sm font-medium uppercase tracking-wider text-zinc-500">
                  Revisão dos erros
                </h2>
                {questoesErradas.map((q) => (
                  <div
                    key={q.id}
                    className="rounded-xl border border-zinc-800 bg-zinc-900 p-4"
                  >
                    <p className="text-zinc-200">{q.enunciado}</p>
                    <p className="mt-3 text-sm text-emerald-400">
                      Resposta correta:{" "}
                      {q.gabarito === "C" ? "CERTO" : "ERRADO"}
                    </p>
                    {q.explicacao && (
                      <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                        {q.explicacao}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid w-full grid-cols-2 gap-3">
            <button
              type="button"
              onClick={verRanking}
              className="rounded-xl border border-zinc-700 bg-zinc-800 px-6 py-5 text-lg font-bold text-zinc-100 transition hover:border-amber-500 hover:text-amber-300 active:scale-95"
            >
              VER RANKING
            </button>
            <button
              type="button"
              onClick={jogarComPadrao}
              className="rounded-xl bg-emerald-600 px-6 py-5 text-lg font-bold text-white transition hover:bg-emerald-500 active:scale-95"
            >
              JOGAR DE NOVO
            </button>
          </div>
        </div>
      </main>
    );
  }

  const questao = questoes[indice];
  const bloqueado =
    faseRound === "resolvendo" || feedback !== null || partidaEncerrada;

  if (!questao) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-4">
        <p className="text-xl text-zinc-300">Preparando questão...</p>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col bg-zinc-950 px-4 py-6">
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6">
        {/* Corrida de pontuação: você vs a sombra do oponente */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-4">
          <div className="flex items-stretch justify-between gap-3">
            <div
              className={`flex-1 rounded-xl border p-3 text-center transition-colors ${
                jogadorLidera
                  ? "border-emerald-500 bg-emerald-950/30"
                  : "border-zinc-800"
              }`}
            >
              <p
                className={`text-xs font-bold uppercase tracking-wide ${
                  jogadorLidera ? "text-emerald-400" : "text-zinc-400"
                }`}
              >
                Você
              </p>
              <p
                className={`mt-1 text-3xl font-black tabular-nums ${
                  jogadorLidera ? "text-emerald-400" : "text-white"
                }`}
              >
                {pontuacaoTotal}
              </p>
            </div>

            <div className="flex items-center text-sm font-black text-zinc-600">
              VS
            </div>

            <div
              className={`flex-1 rounded-xl border p-3 text-center transition-colors ${
                sombraLidera
                  ? "border-emerald-500 bg-emerald-950/30"
                  : "border-zinc-800"
              }`}
            >
              <p
                className={`truncate text-xs font-bold uppercase tracking-wide ${
                  sombraLidera ? "text-emerald-400" : "text-zinc-400"
                }`}
              >
                👤 {oponente?.nome ?? "Sombra"}
              </p>
              <p
                className={`mt-1 text-3xl font-black tabular-nums ${
                  sombraLidera ? "text-emerald-400" : "text-white"
                }`}
              >
                {sombraPontuacao}
              </p>
            </div>
          </div>
        </div>

        {/* Área da questão */}
        <div
          className={`flex flex-1 flex-col items-center justify-center gap-6 rounded-2xl border p-6 transition-colors duration-300 ${
            feedback === "certo"
              ? "border-emerald-500 bg-emerald-950/50"
              : feedback === "errou"
                ? "border-red-500 bg-red-950/50"
                : "border-zinc-800 bg-zinc-900/50"
          }`}
        >
          {feedback && (
            <p
              className={`text-3xl font-black ${
                feedback === "certo" ? "text-emerald-400" : "text-red-400"
              }`}
            >
              {feedback === "certo" ? "Certo!" : "Errou!"}
            </p>
          )}

          <p className="text-sm font-medium uppercase tracking-wider text-zinc-500">
            Questão {indice + 1} de {totalPartida}
          </p>

          <div
            className={`text-7xl font-bold tabular-nums transition-colors duration-300 ${
              timerUrgente ? "text-red-500" : "text-white"
            }`}
          >
            {segundos}
          </div>

          <p className="text-center text-lg leading-relaxed text-zinc-200">
            {questao.enunciado}
          </p>

          <div className="flex w-full flex-col gap-4 sm:flex-row">
            <button
              type="button"
              disabled={bloqueado}
              onClick={() => resolverRound("C")}
              className="flex-1 rounded-xl bg-emerald-600 py-6 text-2xl font-bold text-white transition hover:bg-emerald-500 active:scale-95 disabled:opacity-40 disabled:active:scale-100"
            >
              CERTO
            </button>
            <button
              type="button"
              disabled={bloqueado}
              onClick={() => resolverRound("E")}
              className="flex-1 rounded-xl bg-red-600 py-6 text-2xl font-bold text-white transition hover:bg-red-500 active:scale-95 disabled:opacity-40 disabled:active:scale-100"
            >
              ERRADO
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
