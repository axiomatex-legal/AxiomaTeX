export const SAMPLE_NOTES = [
  {id:'action', title:'The principle of least action', source:String.raw`How does nature choose a path?

In classical mechanics, we describe motion through the action $S[q]$. The physical path makes the action stationary:

$$S[q]=\int_{t_0}^{t_1}L(q,\dot q,t)\,dt,\qquad \delta S=0.$$

Here, $L=T-V$ is the Lagrangian: kinetic energy minus potential energy. Stationary does not necessarily mean a minimum.

\begin{align}
\frac{d}{dt}\frac{\partial L}{\partial\dot q}
-\frac{\partial L}{\partial q}&=0.
\end{align}

This is the Euler--Lagrange equation. It turns a statement about a whole path into a local equation of motion.

Follow the idea into [[Euler-Lagrange equation]], [[Harmonic oscillator]], and [[Noether's theorem]].

Try adding a formula of your own. Close its delimiters, pause, and watch it typeset. Tap any equation to edit its source.`},
  {id:'euler',title:'Euler-Lagrange equation',source:String.raw`Start with [[The principle of least action]]. For a smooth variation $q_\varepsilon=q+\varepsilon\eta$ with fixed endpoints, integration by parts gives

\begin{align*}
\delta S&=\int_{t_0}^{t_1}\left(\frac{\partial L}{\partial q}\eta+\frac{\partial L}{\partial\dot q}\dot\eta\right)dt\\
&=\int_{t_0}^{t_1}\left(\frac{\partial L}{\partial q}-\frac{d}{dt}\frac{\partial L}{\partial\dot q}\right)\eta\,dt.
\end{align*}

Because this holds for every admissible variation, the term multiplying the variation must vanish. See [[Harmonic oscillator]] for an example.`},
  {id:'oscillator',title:'Harmonic oscillator',source:String.raw`A mass on a spring is a useful first example of [[Euler-Lagrange equation]]. Its Lagrangian is

$$L=\frac12 m\dot q^2-\frac12 kq^2.$$

The equation of motion and its angular frequency are

\begin{align*}
m\ddot q+kq&=0, & \omega&=\sqrt{k/m}.
\end{align*}

The total [[Energy]] is constant when the system is isolated.`},
  {id:'noether',title:"Noether's theorem",source:String.raw`A continuous symmetry of the action leads to a conserved quantity, under the hypotheses of Noether's theorem.

Time-translation symmetry gives conservation of [[Energy]]. Spatial translation symmetry gives conservation of momentum.

For a time-independent Lagrangian,

$$E=\sum_i\dot q_i\frac{\partial L}{\partial\dot q_i}-L.$$

This connects [[Symmetry]] with [[The principle of least action]].`},
  {id:'energy',title:'Energy',source:String.raw`For the [[Harmonic oscillator]],

$$E=\frac12 m\dot q^2+\frac12 kq^2.$$

Differentiating along a solution gives

$$\frac{dE}{dt}=\dot q\,(m\ddot q+kq)=0.$$

The broader reason comes from [[Noether's theorem]] and time-translation [[Symmetry]].`},
  {id:'symmetry',title:'Symmetry',source:String.raw`A symmetry is a transformation that preserves the relevant structure of a system.

For an isolated mechanical system, shifting the origin of time leaves the laws unchanged. [[Noether's theorem]] connects that invariance to a conserved quantity.

The language of [[The principle of least action]] makes these connections especially clear.`},
];
