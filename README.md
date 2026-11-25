<p>
  <a href="https://kiarashfa.github.io/Markey/">
    <img src="public/og-image.jpg" alt="Markey: Every car, every figure, sourced." width="100%">
  </a>
</p>

<div align="center">

[![Live site](https://img.shields.io/badge/Live_site-kiarashfa.github.io%2FMarkey-3b8fe0?style=for-the-badge)](https://kiarashfa.github.io/Markey/) [![Donate with PayPal](https://img.shields.io/badge/Donate_on_PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white)](https://www.paypal.com/donate/?hosted_button_id=S3BD5XFBMMWSJ) [![Buy Me a Coffee](https://img.shields.io/badge/Buy_Me_a_Coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://www.buymeacoffee.com/kiarashfa)

![Website status](https://img.shields.io/website?url=https%3A%2F%2Fkiarashfa.github.io%2FMarkey%2F&label=website&style=flat) ![Deployment](https://img.shields.io/github/deployments/kiarashfa/Markey/github-pages?style=flat) ![Last commit](https://img.shields.io/github/last-commit/kiarashfa/Markey?style=flat) ![Commit activity](https://img.shields.io/github/commit-activity/y/kiarashfa/Markey?style=flat) ![Created](https://img.shields.io/github/created-at/kiarashfa/Markey?style=flat) ![Stars](https://img.shields.io/github/stars/kiarashfa/Markey?style=flat)

</div>

**Markey** (from _marque_ + _key_) is a non-profit encyclopedia of production cars. A marque is the automotive world's word for a car's make, and swapping the end of it for key is a small joke that happens to be true twice over: the key you turn, and a key into the database.

Every figure is either sourced or computed, and it always says which; a number nobody has found yet is shown as a gap. Acceleration, top speed, drag and braking are modeled from each car's published specifications and shown beside the manufacturer's claims, and a working wind tunnel runs in your browser. You can even specify a car that never existed and put its shape in the tunnel.

Under the hood, it is built with Astro and Svelte. Every car is structured content that a schema checks at build time: a placeholder that carries a number, or a citation that points at nothing, stops the build. The wind tunnel is a lattice-Boltzmann solver running on your GPU, validated against a published drag correlation, and it withdraws its own figure rather than report one from an unstable solve.

## License and credits

The code is released under the [KFA Source-Available License 1.0](LICENSE). It is **source-available, not open source**: you can read it, fork it and run it privately, but deploying it, modifying it and commercial use need written permission.

Third-party software, data and media are credited in [THIRD_PARTY.md](THIRD_PARTY.md).

---

© 2026 Kiarash Farajzadehahary.

Made with ❤️ for those who find joy in every mile.
