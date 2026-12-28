cask "printer-simulator" do
  version "1.2.0"
  sha256 "c4f8ae3ba1b795422a1302e0b6067e1893110032bfbd39409a2cf37eb19ff1a0"

  url "https://github.com/chengboonrong/printer-simulator/releases/download/v#{version}/Printer-Simulator-macOS-universal.zip"
  name "Printer Simulator"
  desc "ESC/POS receipt and TM-L100 label printer simulator"
  homepage "https://github.com/chengboonrong/printer-simulator"

  depends_on macos: :ventura

  app "Printer Simulator.app"
end
