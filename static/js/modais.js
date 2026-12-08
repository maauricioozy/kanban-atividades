// Modais auxiliares: bloqueio e confirmação. Módulo nativo (R8); a entrada é /static/app.js.
import { $ } from "./util.js";

/* ---- Modais auxiliares --------------------------------------------------- */
export function pedirBloqueio() {
  return new Promise((resolve) => {
    const dlg = $("dlg-bloqueio");
    $("b-motivo").value = "";
    $("b-condicao").value = "";
    $("b-revisao").value = "";
    $("bloqueio-erro").hidden = true;
    const form = $("form-bloqueio"), voltar = $("btn-bloqueio-cancela");
    function fechar(v) {
      form.removeEventListener("submit", aoEnviar);
      voltar.removeEventListener("click", aoCancelar);
      dlg.removeEventListener("cancel", aoCancelar);
      if (dlg.open) dlg.close();
      resolve(v);
    }
    function aoEnviar(e) {
      e.preventDefault();
      const motivo = $("b-motivo").value.trim(), condicao = $("b-condicao").value.trim(), revisao = $("b-revisao").value;
      if (!motivo || !condicao || !revisao) {
        $("bloqueio-erro").textContent = "Preencha os três campos para travar.";
        $("bloqueio-erro").hidden = false;
        (!motivo ? $("b-motivo") : (!condicao ? $("b-condicao") : $("b-revisao"))).focus();
        return;
      }
      fechar({ motivo_bloqueio: motivo, condicao_desbloqueio: condicao, data_revisao: revisao });
    }
    function aoCancelar(e) { if (e) e.preventDefault(); fechar(null); }
    form.addEventListener("submit", aoEnviar);
    voltar.addEventListener("click", aoCancelar);
    dlg.addEventListener("cancel", aoCancelar);
    dlg.showModal();
    setTimeout(() => $("b-motivo").focus(), 50);
  });
}
export function confirmar(titulo, texto, rotuloSim) {
  return new Promise((resolve) => {
    const dlg = $("dlg-confirma");
    $("confirma-titulo").textContent = titulo;
    $("confirma-texto").replaceChildren(texto);
    const sim = $("confirma-sim"), nao = $("confirma-nao");
    sim.textContent = rotuloSim || "Confirmar";
    function fechar(v) {
      sim.removeEventListener("click", aoSim);
      nao.removeEventListener("click", aoNao);
      dlg.removeEventListener("cancel", aoNao);
      if (dlg.open) dlg.close();
      resolve(v);
    }
    function aoSim() { fechar(true); }
    function aoNao(e) { if (e) e.preventDefault(); fechar(false); }
    sim.addEventListener("click", aoSim);
    nao.addEventListener("click", aoNao);
    dlg.addEventListener("cancel", aoNao);
    dlg.showModal();
    setTimeout(() => nao.focus(), 30);
  });
}
