/* ==========================================================================
   Atividades v4: entrada do front (módulo nativo, sem build).
   Conversa com a API do FastAPI (sessão por cookie + cabeçalho X-Kanban) e usa
   SortableJS no arraste. Pomodoro e celebração vivem nos próprios arquivos.

   R8: a lógica mora em /static/js/*.js, um módulo por área. Esta entrada só
   importa os módulos, expõe o que eles exportam em window e inicia a tela.

   Por que tudo em window: com script clássico, toda função de topo era global.
   Os testes (Playwright e Node), o pomodoro (window.toast) e quem depura pelo
   console contam com isso. Object.assign copia a referência: estado é o mesmo
   objeto nos módulos e em window. Não há `let` exportado (valor copiado ficaria
   velho); estado mutável vive dentro de `estado`.

   Cache: o servidor versiona só o que o HTML cita (?v=<hash> => immutable por
   um ano) e serve /static/ sem ?v= com no-cache (revalida a cada carga, 304
   quando nada mudou). Esta entrada sai com ?v= no index.html; os imports abaixo
   vão sem versão, de propósito: cada módulo revalida e nunca fica velho depois
   de um deploy. Pôr ?v= num import ou num modulepreload criaria outra URL para
   o mesmo módulo e ele carregaria duas vezes; um importmap não serve porque o
   versionador não reescreve JSON. Custo: uma revalidação (304) por módulo por
   carga, em paralelo. Se um dia pesar, o caminho é versionar os imports aqui
   no deploy (hash de cada arquivo), não no navegador.
   ========================================================================== */
import * as m_estado from "./js/estado.js";
import * as m_api from "./js/api.js";
import * as m_util from "./js/util.js";
import * as m_regras from "./js/regras.js";
import * as m_filtros from "./js/filtros.js";
import * as m_quadro from "./js/quadro.js";
import * as m_navegacao from "./js/navegacao.js";
import * as m_movimento from "./js/movimento.js";
import * as m_telas from "./js/telas.js";
import * as m_drawer from "./js/drawer.js";
import * as m_modais from "./js/modais.js";
import * as m_paleta from "./js/paleta.js";
import * as m_tema from "./js/tema.js";
import * as m_atalhos from "./js/atalhos.js";
import * as m_hoje from "./js/hoje.js";
import * as m_triagem from "./js/triagem.js";
import * as m_delegadas from "./js/delegadas.js";
import * as m_revisar from "./js/revisar.js";
import * as m_metricas from "./js/metricas.js";
import * as m_recorrencias from "./js/recorrencias.js";
import * as m_arquivadas from "./js/arquivadas.js";
import * as m_diario from "./js/diario.js";
import * as m_eventos from "./js/eventos.js";

for (const m of [m_estado, m_api, m_util, m_regras, m_filtros, m_quadro, m_navegacao, m_movimento, m_telas, m_drawer, m_modais, m_paleta, m_tema, m_atalhos, m_hoje, m_triagem, m_delegadas, m_revisar, m_metricas, m_recorrencias, m_arquivadas, m_diario, m_eventos]) Object.assign(window, m);

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", m_eventos.iniciar);
else m_eventos.iniciar();
