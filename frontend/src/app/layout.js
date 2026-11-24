import "./globals.css";

export const metadata = {
  title: "EOP | Infrastructure Command Center",
  description: "Enterprise infrastructure monitoring, incident response, and operations control.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
