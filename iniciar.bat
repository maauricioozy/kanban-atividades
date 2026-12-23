@echo off
rem Dois cliques: prepara o Kanban na primeira vez e abre o quadro no navegador.
setlocal
cd /d "%~dp0"
title Kanban de Atividades
fc /b requirements.txt ".venv\pronto" >nul 2>&1 && ".venv\Scripts\python.exe" -c "" >nul 2>&1 && goto abrir
set "PY="
for %%C in ("py -3" "python") do if not defined PY %%~C -c "import sys; sys.exit(sys.version_info[:2] < (3, 12))" >nul 2>&1 && set "PY=%%~C"
if not defined PY goto sem_python
echo Preparando o Kanban. Na primeira vez demora cerca de um minuto.
%PY% -m venv --clear .venv || goto falhou
".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt || goto falhou
copy /y requirements.txt ".venv\pronto" >nul
:abrir
".venv\Scripts\python.exe" run_local.py --abrir %*
if errorlevel 1 pause
exit /b

:sem_python
echo O Kanban precisa do Python 3.12 ou mais novo, que vem de python.org e custa zero.
choice /c SN /m "Instalar o Python agora"
if errorlevel 2 exit /b 1
winget install -e --id Python.Python.3.13 --scope user
echo Feche esta janela e abra o iniciar.bat de novo.
pause
exit /b

:falhou
echo O preparo falhou. Confira a internet e abra o iniciar.bat de novo.
pause
exit /b 1
